import sharp from "sharp";
import { check, dimensions, fields, range } from "./geometry.mjs";
import { decode, coverage, digest } from "./photo.mjs";

// All inputs share the oriented source pixel grid. Only explicit grayscale
// imports interpret RGB as a selection. Ordinary masks use alpha throughout.
function regionBounds(region, image, field) {
  const { x, y, width, height } = region;
  check(
    [x, y, width, height].every(Number.isSafeInteger) &&
      x >= 0 &&
      y >= 0 &&
      width > 0 &&
      height > 0 &&
      x + width <= image.width &&
      y + height <= image.height,
    field,
    "Use integer bounds inside the oriented " + image.width + " × " + image.height + " source.",
    "crop_bounds",
  );
}

function geometry(image, shape) {
  fields(shape, ["kind", "x", "y", "width", "height"], "shape");
  regionBounds(shape, image, "shape");
  const { kind, x, y, width, height } = shape;
  check(["rect", "ellipse"].includes(kind), "shape.kind");
  const values = Buffer.alloc(image.width * image.height);
  for (let row = 0; row < height; row++) {
    const start = (y + row) * image.width + x;
    if (kind === "rect") values.fill(255, start, start + width);
    else {
      const dy = (row * 2 + 1) / height - 1;
      for (let col = 0; col < width; col++) {
        const dx = (col * 2 + 1) / width - 1;
        if (dx * dx + dy * dy <= 1) values[start + col] = 255;
      }
    }
  }
  return values;
}

function readMask(image, field, gray = false) {
  const { data, width, height } = image;
  const values = Buffer.alloc(width * height);
  let some = false,
    someBackground = false;
  for (let i = 0, j = 0; i < values.length; i++, j += 4) {
    if (gray && (data[j] !== data[j + 1] || data[j] !== data[j + 2] || data[j + 3] !== 255))
      check(false, field, "Use an opaque grayscale mask for gray mode.", "invalid_mask");
    const a = gray ? data[j] : data[j + 3];
    values[i] = a;
    if (a > 0) some = true;
    if (a === 0) someBackground = true;
  }
  check(
    some && someBackground,
    field,
    "Choose a nonempty mask with a clear background.",
    "invalid_mask",
  );
  return values;
}

// Two separable passes over a square window, clipped to image bounds. The
// monotone deque keeps min/max work linear even for large radii on 16 MP images.
function filter(values, width, height, radius, op) {
  const temp = Buffer.alloc(values.length);
  const queue = new Int32Array(Math.max(width, height));
  function pass(src, dst, length, count, stride, step) {
    for (let line = 0; line < count; line++) {
      const start = line * step;
      let first = 0,
        end = 0,
        sum = 0,
        next = 0;
      for (let pos = 0; pos < length; pos++) {
        const left = Math.max(0, pos - radius);
        if (op === "feather") {
          if (left > 0) sum -= src[start + (left - 1) * stride];
          while (next < length && next <= pos + radius) sum += src[start + next++ * stride];
          dst[start + pos * stride] = Math.round(sum / (next - left));
          continue;
        }
        while (first < end && queue[first] < left) first++;
        while (next < length && next <= pos + radius) {
          const value = src[start + next * stride];
          while (first < end) {
            const last = src[start + queue[end - 1] * stride];
            if (op === "expand" ? last > value : last < value) break;
            end--;
          }
          queue[end++] = next++;
        }
        dst[start + pos * stride] = src[start + queue[first] * stride];
      }
    }
  }
  pass(values, temp, width, height, 1, width);
  pass(temp, values, height, width, width, 1);
}

function refine(source, recipe, mask, other) {
  const { shape, mode = "alpha", combine, invert = false } = recipe;
  check(["alpha", "gray"].includes(mode) && (mode === "alpha" || !!mask), "mode");
  check(typeof invert === "boolean", "invert");
  check(!other || !shape, "shape", "Supply a second mask or a shape.");
  check(mask || shape, "mask", "Supply a mask or a shape.");
  const primary = mask ? readMask(mask, "mask", mode === "gray") : geometry(source, shape);
  const secondary = other
    ? readMask(other, "other")
    : mask && shape
      ? geometry(source, shape)
      : null;
  check(
    secondary
      ? !!mask && ["add", "subtract", "intersect"].includes(combine)
      : combine === undefined,
    "combine",
    "Supply a mask and either a shape or second mask to combine.",
  );
  for (let i = 0; i < primary.length; i++) {
    let a = primary[i];
    if (combine === "add") a = Math.max(a, secondary[i]);
    if (combine === "intersect") a = Math.min(a, secondary[i]);
    if (combine === "subtract") a = Math.max(0, a - secondary[i]);
    primary[i] = invert ? 255 - a : a;
  }
  for (const op of ["expand", "contract", "feather"]) {
    const radius = recipe[op] === undefined ? 0 : recipe[op];
    check(
      Number.isInteger(radius) && range(radius, 0, 256),
      op,
      "Use a whole radius from 0 to 256 pixels.",
    );
    if (radius) filter(primary, source.width, source.height, radius, op);
  }
  return primary;
}

function bounds(width, height) {
  let left = width,
    top = height,
    right = -1,
    bottom = -1;
  return {
    add(i) {
      const x = i % width,
        y = Math.floor(i / width);
      left = Math.min(x, left);
      right = Math.max(x, right);
      top = Math.min(y, top);
      bottom = Math.max(y, bottom);
    },
    box() {
      return right < 0
        ? null
        : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
    },
  };
}

function measure(source, values, lock) {
  const box = bounds(source.width, source.height);
  let selected = 0,
    blended = 0,
    locked = 0;
  for (let i = 0; i < values.length; i++) {
    // Even a partly covered lock is a hard exclusion after all edge edits.
    if (lock && lock.data[i * 4 + 3]) {
      values[i] = 0;
      locked++;
    }
    const a = values[i];
    if (!a) continue;
    if (a === 255) selected++;
    else blended++;
    box.add(i);
  }
  return {
    bounds: box.box(),
    selected_pixels: selected,
    blended_pixels: blended,
    protected_pixels: values.length - selected - blended,
    locked_pixels: locked,
  };
}

function maskPixels(values, binary) {
  const data = Buffer.alloc(values.length * 4, 255);
  for (let i = 0; i < values.length; i++) {
    if (binary) {
      if (!values[i]) data.fill(0, 4 * i, 4 * i + 3);
    } else data[4 * i + 3] = values[i];
  }
  return data;
}

function cutout(source, values) {
  const out = Buffer.from(source.data);
  // A hosted result may already include partial source coverage. Intersect
  // it once instead of multiplying the original alpha by itself.
  for (let i = 0; i < values.length; i++) out[i * 4 + 3] = Math.min(out[i * 4 + 3], values[i]);
  return out;
}

function composite(source, candidate, values) {
  const out = Buffer.from(source.data);
  for (let i = 0, j = 0; i < values.length; i++, j += 4) {
    const a = values[i];
    if (a === 0) continue;
    if (a === 255) {
      out[j] = candidate.data[j];
      out[j + 1] = candidate.data[j + 1];
      out[j + 2] = candidate.data[j + 2];
      out[j + 3] = candidate.data[j + 3];
      continue;
    }
    // Premultiplied sRGB interpolation keeps transparent colors out of the seam.
    const left = (255 - a) * source.data[j + 3],
      right = a * candidate.data[j + 3];
    if (left + right)
      for (let c = 0; c < 3; c++)
        out[j + c] = Math.round(
          (left * source.data[j + c] + right * candidate.data[j + c]) / (left + right),
        );
    out[j + 3] = Math.round((left + right) / 255);
  }
  return out;
}

function compare(source, result, values, heatmap) {
  const changedBounds = bounds(source.width, source.height);
  let changed = 0,
    damaged = 0;
  for (let i = 0, j = 0; i < values.length; i++, j += 4) {
    const diff = source.data.readUInt32LE(j) !== result.data.readUInt32LE(j);
    if (diff) {
      changed++;
      if (!values[i]) {
        damaged++;
        changedBounds.add(i);
      }
    }
    if (heatmap) heatmap.writeUInt32BE(!diff ? 0x000000ff : values[i] ? 0x00ffffff : 0xff0000ff, j);
  }
  return {
    changed_pixels: changed,
    changed_protected_pixels: damaged,
    passed: damaged === 0,
    bounds: changedBounds.box(),
  };
}

function preview(source, candidate, values, view) {
  check(
    ["original", "overlay", "checker", "light", "dark", "background", "seam"].includes(view),
    "view",
  );
  if (view === "original") return source.data;
  if (["overlay", "seam", "background"].includes(view)) check(!!values, "mask");
  if (view === "background") check(!!candidate, "candidate");
  const { width, height } = source;
  const out = Buffer.from(view === "seam" && candidate ? candidate.data : source.data);
  for (let i = 0, j = 0; i < width * height; i++, j += 4) {
    const x = i % width,
      y = Math.floor(i / width);
    if (view === "seam") {
      const a = values[i];
      if (
        a &&
        (a !== 255 ||
          (x && !values[i - 1]) ||
          (x + 1 < width && !values[i + 1]) ||
          (y && !values[i - width]) ||
          (y + 1 < height && !values[i + width]))
      )
        out.writeUInt32BE(0x00ffffff, j);
      continue;
    }
    if (view === "overlay") {
      const alpha = values[i] / 510;
      out[j] = Math.round(out[j] * (1 - alpha) + 255 * alpha);
      out[j + 1] = Math.round(out[j + 1] * (1 - alpha));
      out[j + 2] = Math.round(out[j + 2] * (1 - alpha) + 100 * alpha);
      out[j + 3] = Math.max(out[j + 3], values[i]);
      continue;
    }
    const a = Math.min(out[j + 3], values ? values[i] : 255);
    const checker = ((x >>> 4) + (y >>> 4)) % 2 ? 210 : 160;
    const matte = view === "light" ? 255 : view === "dark" ? 0 : checker;
    const bg = view === "background" ? candidate.data : null;
    const behind = ((255 - a) * (bg ? bg[j + 3] : 255)) / 255;
    if (a + behind)
      for (let c = 0; c < 3; c++)
        out[j + c] = Math.round(
          (out[j + c] * a + (bg ? bg[j + c] : matte) * behind) / (a + behind),
        );
    out[j + 3] = Math.round(a + behind);
  }
  return out;
}

const parameters = {
  prepare: [],
  select: ["shape", "mode", "combine", "invert", "expand", "contract", "feather"],
  cutout: [],
  "provider-mask": [],
  composite: ["redraw"],
  compare: ["redraw"],
  preview: ["view", "region", "maxSide"],
};

// Decode once in the worker and keep all coordinates relative to the oriented
// original. Generated PNGs are checked after encoding, before publication.
export async function still(source, recipe, { mask, other, candidate, lock } = {}) {
  const { width, height } = source;
  dimensions(width, height, "asset");
  for (const [field, input] of Object.entries({ source, mask, other, candidate, lock })) {
    if (input === undefined) continue;
    check(
      input?.width === width &&
        input.height === height &&
        Buffer.isBuffer(input.data) &&
        input.data.length === 4 * width * height,
      field,
      "Use an oriented " + width + " × " + height + " RGBA image.",
      "dimension_mismatch",
    );
  }
  const op = recipe?.op;
  check(typeof op === "string" && Object.hasOwn(parameters, op), "op");
  fields(recipe, ["op", ...parameters[op]], "recipe");
  const { redraw = false, region, maxSide, view = "original" } = recipe;
  const patch = op === "composite" || op === "compare";
  check(
    typeof redraw === "boolean" && (!redraw || (!lock && !mask)),
    "redraw",
    "Full redraw requires an explicit request with no mask or lock.",
  );
  if (patch) check(!!candidate, "candidate");
  if (candidate)
    check(patch || (op === "preview" && ["seam", "background"].includes(view)), "candidate");
  if (other) check(op === "select", "other");
  if (op === "prepare") check(!mask && !lock, "mask");
  if (op === "preview" && view === "original") check(!mask && !lock, "mask");
  if (lock) check(mask || op === "select", "lock");

  let values;
  if (op === "select") values = refine(source, recipe, mask, other);
  else if (redraw) values = Buffer.alloc(width * height, 255);
  else if (mask) values = readMask(mask, "mask");
  else
    check(
      op === "preview" || op === "prepare",
      "mask",
      "Supply the approved edit selection.",
      "invalid_mask",
    );
  const details = {};
  if (values) {
    details.selection = measure(source, values, lock);
    check(
      details.selection.bounds && (redraw || details.selection.protected_pixels > 0),
      "mask",
      "Use a selection containing both visible and excluded pixels.",
      "invalid_mask",
    );
  }

  let data;
  if (op === "prepare") data = source.data;
  if (op === "preview") data = preview(source, candidate, values, view);
  if (op === "select" || op === "provider-mask") data = maskPixels(values, op === "provider-mask");
  if (op === "cutout") data = cutout(source, values);
  if (op === "composite") data = composite(source, candidate, values);
  if (op === "compare") {
    data = Buffer.alloc(source.data.length);
    details.comparison = compare(source, candidate, values, data);
  }

  let image = sharp(data, { raw: { width, height, channels: 4 } });
  if (region !== undefined) {
    fields(region, ["x", "y", "width", "height"], "region");
    regionBounds(region, source, "region");
    image = image.extract({
      left: region.x,
      top: region.y,
      width: region.width,
      height: region.height,
    });
  }
  if (maxSide !== undefined) {
    check(Number.isInteger(maxSide) && range(maxSide, 1, 16384), "maxSide");
    image = image.resize({
      width: maxSide,
      height: maxSide,
      fit: "inside",
      withoutEnlargement: true,
    });
  }
  const bytes = await image.png().toBuffer();
  const { image: result } = await decode(bytes, "output");
  const stats = coverage(result);
  if (op === "cutout")
    check(
      stats.alpha.transparent < width * height,
      "mask",
      "Select visible pixels.",
      "invalid_mask",
    );
  if (op === "composite") {
    details.comparison = compare(source, result, values);
    check(details.comparison.passed, "output", "Protected pixels changed.", "protected_mismatch");
  }
  return {
    bytes,
    report: { ...stats, format: "png", sha256: digest(bytes), bytes: bytes.length, ...details },
  };
}
