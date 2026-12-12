import sharp from "sharp";
import { createHash } from "node:crypto";
import { DocumentError } from "../runtime/src/document.mjs";
import { adjust } from "./adjust.mjs";
import { check, dimensions, fields, pixelLimit, range, rectify } from "./geometry.mjs";

export const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const raster = ({ data, width, height }) => sharp(data, { raw: { width, height, channels: 4 } });
async function pixels(op) {
  const {
    data,
    info: { width, height, channels },
  } = await op.toColourspace("srgb").ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  check(channels === 4, "asset");
  return { data, width, height };
}

export async function decode(bytes, field = "asset") {
  check(
    Buffer.isBuffer(bytes) &&
      bytes.length <= 64 * 1024 * 1024 &&
      (bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) ||
        bytes.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex")) ||
        (bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP")),
    field,
    "Choose a PNG, JPEG or WebP under 64 MiB.",
    "unsupported_image",
  );
  try {
    const input = sharp(bytes, { limitInputPixels: pixelLimit, failOn: "warning" });
    const meta = await input.metadata();
    dimensions(meta.width, meta.height, field);
    check(
      ["png", "jpeg", "webp"].includes(meta.format) && !(meta.pages > 1),
      field,
      "Use a single static PNG, JPEG or WebP.",
      "unsupported_image",
    );
    return { image: await pixels(input.autoOrient()), meta };
  } catch (e) {
    if (e instanceof DocumentError) throw e;
    throw new DocumentError(
      "invalid_image",
      field,
      "Verify the file and decode a single image up to 16 megapixels.",
    );
  }
}

export function coverage({ data, width, height }) {
  let transparent = 0,
    partial = 0,
    opaque = 0,
    weight = 0;
  const rgb = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a === 0) transparent++;
    else if (a === 255) opaque++;
    else partial++;
    weight += a;
    for (let c = 0; c < 3; c++) rgb[c] += a * data[i + c];
  }
  return {
    width,
    height,
    mean_srgb: weight ? rgb.map((v) => Math.round(v / weight)) : null,
    alpha: { transparent, partial, opaque },
  };
}
export async function inspectPhoto(bytes) {
  const { image, meta } = await decode(bytes);
  return {
    ...coverage(image),
    format: meta.format,
    encoded: {
      width: meta.width,
      height: meta.height,
      space: meta.space,
      depth: meta.depth,
      channels: meta.channels,
      alpha: meta.hasAlpha,
      orientation: meta.orientation ?? 1,
    },
    metadata: ["exif", "icc", "iptc", "xmp", "comments"].filter((k) => meta[k]?.length),
    sha256: digest(bytes),
    bytes: bytes.length,
  };
}

async function geometry(image, recipe) {
  const { crop, mirror, rotate, perspective, resize } = recipe;
  if (crop !== undefined) {
    fields(crop, ["left", "top", "width", "height"], "crop");
    const { left, top, width, height } = crop;
    check(
      [left, top, width, height].every(Number.isSafeInteger) &&
        left >= 0 &&
        top >= 0 &&
        width > 0 &&
        height > 0 &&
        left + width <= image.width &&
        top + height <= image.height,
      "crop",
      "Use integer left, top, width and height within the oriented " +
        image.width +
        " × " +
        image.height +
        " image.",
      "crop_bounds",
    );
    image = await pixels(raster(image).extract(crop));
  }
  if (perspective !== undefined) image = rectify(image, perspective);
  if (mirror !== undefined) {
    check(["horizontal", "vertical"].includes(mirror), "mirror");
    image = await pixels(mirror === "horizontal" ? raster(image).flop() : raster(image).flip());
  }
  if (rotate !== undefined) {
    check(range(rotate, -360, 360), "rotate");
    if (rotate % 90 !== 0) {
      const theta = (rotate * Math.PI) / 180,
        c = Math.abs(Math.cos(theta)),
        s = Math.abs(Math.sin(theta));
      dimensions(
        Math.ceil(image.width * c + image.height * s),
        Math.ceil(image.height * c + image.width * s),
        "rotate",
      );
    }
    image = await pixels(raster(image).rotate(rotate, { background: "#00000000" }));
  }
  if (resize !== undefined) {
    fields(resize, ["width", "height", "fit"], "resize");
    const { width, height, fit = "contain" } = resize;
    dimensions(width, height, "resize");
    check(["cover", "contain", "fill"].includes(fit), "resize.fit");
    image = await pixels(raster(image).resize({ width, height, fit, background: "#00000000" }));
  }
  return image;
}

async function encode(image, options) {
  fields(options, ["format", "quality", "compression", "lossless", "matte", "metadata"], "export");
  const { format, metadata = "strip", quality, lossless, compression, matte } = options;
  check(["png", "webp", "jpeg"].includes(format), "export.format");
  check(metadata === "strip", "export.metadata", "Only stripping private metadata is supported.");
  check(
    quality === undefined ||
      (format !== "png" && Number.isInteger(quality) && range(quality, 1, 100)),
    "export.quality",
  );
  check(
    compression === undefined ||
      (format === "png" && Number.isInteger(compression) && range(compression, 0, 9)),
    "export.compression",
  );
  check(
    lossless === undefined ||
      (format === "webp" && typeof lossless === "boolean" && !(lossless && quality !== undefined)),
    "export.lossless",
  );
  check(
    matte === undefined ||
      (format === "jpeg" && typeof matte === "string" && /^#[a-f0-9]{6}$/i.test(matte)),
    "export.matte",
  );
  let op = raster(image);
  if (format === "jpeg")
    op = op
      .flatten({ background: matte ?? "#ffffff" })
      .jpeg({ quality: quality ?? 90, chromaSubsampling: "4:4:4" });
  if (format === "webp")
    op = op.webp({ lossless: lossless ?? false, quality: quality ?? 90, alphaQuality: 100 });
  if (format === "png") op = op.png({ compressionLevel: compression ?? 6 });
  const bytes = await op.toBuffer();
  const inspected = await inspectPhoto(bytes);
  check(
    inspected.width === image.width &&
      inspected.height === image.height &&
      inspected.format === format &&
      !inspected.metadata.length,
    "export",
    "Check the image codec installation.",
    "invalid_export",
  );
  return { bytes, report: inspected };
}

export async function editPhoto(bytes, recipe, mask) {
  fields(
    recipe,
    ["crop", "mirror", "rotate", "perspective", "resize", "adjust", "export"],
    "recipe",
  );
  let { image } = await decode(bytes);
  if (mask !== undefined) {
    const { image: alpha, meta } = await decode(mask, "mask");
    check(
      meta.hasAlpha && alpha.width === image.width && alpha.height === image.height,
      "mask",
      "Supply an alpha mask at the oriented source size.",
      "invalid_mask",
    );
    for (let i = 3; i < image.data.length; i += 4)
      image.data[i] = Math.round((image.data[i] * alpha.data[i]) / 255);
  }
  image = await geometry(image, recipe);
  if (recipe.adjust !== undefined) {
    adjust(image, recipe.adjust);
    const { blur, sharpen } = recipe.adjust;
    if (blur) image = await pixels(raster(image).blur(blur));
    if (sharpen) image = await pixels(raster(image).sharpen({ sigma: sharpen }));
  }
  return encode(image, recipe.export);
}
