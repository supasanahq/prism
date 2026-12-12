import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { editPhoto, inspectPhoto, digest } from "./photo.mjs";
import { rectify } from "./geometry.mjs";
const png = { format: "png" };
const rgba = (data, width, height) =>
  sharp(Buffer.from(data), { raw: { width, height, channels: 4 } });
const raw = (bytes) => sharp(bytes).ensureAlpha().raw().toBuffer();
const pixels = [
  255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 0, 255, 0, 255, 255, 128, 255, 0, 255,
  0,
];
const input = () => rgba(pixels, 3, 2).png().toBuffer();

test("EXIF 6 is applied once before crop. Mirror and rotation operate in order, preserving input", async () => {
  const bytes = await rgba(pixels, 3, 2)
    .withMetadata({ orientation: 6 })
    .withExifMerge({ IFD0: { Artist: "PRIVATE" } })
    .png()
    .toBuffer();
  const original = Buffer.from(bytes);
  const report = await inspectPhoto(bytes);
  assert.equal(report.encoded.orientation, 6);
  assert.deepEqual([report.width, report.height], [2, 3]);
  assert.deepEqual(report.alpha, { opaque: 4, transparent: 1, partial: 1 });
  assert(report.metadata.includes("exif"));
  assert(!JSON.stringify(report).includes("PRIVATE"));
  const crop = { left: 0, top: 0, width: 2, height: 1 };
  const out = await editPhoto(bytes, { crop, mirror: "horizontal", rotate: 90, export: png });
  assert.deepEqual([out.report.width, out.report.height], [1, 2]);
  assert.deepEqual([...(await raw(out.bytes))], [255, 0, 0, 255, 255, 255, 0, 255]);
  assert.deepEqual(out.report.metadata, []);
  await assert.rejects(editPhoto(bytes, { crop: { ...crop, width: 3 }, export: png }), {
    code: "crop_bounds",
    field: "crop",
    remedy: /2 × 3/,
  });
  assert.deepEqual(bytes, original);
});

test("clockwise homography samples corners and weights the transparent edge by alpha", async () => {
  const data = Buffer.from([255, 0, 0, 255, 0, 0, 255, 0, 255, 0, 0, 255, 0, 0, 255, 0]);
  const p = {
    width: 3,
    height: 3,
    points: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
  };
  const out = rectify({ data, width: 2, height: 2 }, p);
  assert.deepEqual([...out.data.subarray(16, 20)], [255, 0, 0, 128]);
  const projected = await editPhoto(await input(), {
    perspective: {
      ...p,
      points: [
        [0, 0],
        [2, 0],
        [1, 1],
        [0, 1],
      ],
    },
    export: png,
  });
  const got = await raw(projected.bytes);
  assert.deepEqual([...got.subarray(32)], [0, 255, 255, 128]);
  assert.deepEqual([...got.subarray(16, 20)], [109, 219, 73, 199]);
  for (const points of [
    [
      [0, 0],
      [2, 1],
      [2, 0],
      [0, 1],
    ],
    [
      [0, 0],
      [1, 0],
      [2, 0],
      [0, 1],
    ],
    [
      [0, 0],
      [3, 0],
      [2, 1],
      [0, 1],
    ],
  ]) {
    await assert.rejects(editPhoto(await input(), { perspective: { ...p, points }, export: png }), {
      field: "perspective.points",
    });
  }
});

test("exposure uses linear light, saturation uses Rec. 709 luma, contrast pivots at 18 percent", async () => {
  const color = await rgba([64, 128, 32, 255, 255, 0, 0, 255], 2, 1).png().toBuffer();
  const sample = async (adjust) => [
    ...(await raw((await editPhoto(color, { adjust, export: png })).bytes)),
  ];
  assert.deepEqual(await sample({ exposure: 1 }), [90, 176, 47, 255, 255, 0, 0, 255]);
  assert.deepEqual((await sample({ saturation: 0 })).slice(4), [127, 127, 127, 255]);
  assert.deepEqual((await sample({ contrast: 0 })).slice(0, 4), [118, 118, 118, 255]);
  assert.deepEqual((await sample({ temperature: 1 })).slice(0, 4), [72, 128, 27, 255]);
  await assert.rejects(sample({ grain: 0.5 }), { field: "adjust.seed" });
  await assert.rejects(sample({ exposure: 10 }), { field: "adjust.exposure" });
});
test("blur, sharpen, vignette and repeatable grain on a known edge", async () => {
  const data = Buffer.alloc(32 * 32 * 4, 255);
  for (let i = 0; i < 32 * 16; i++) data.fill(64, i * 4, i * 4 + 3);
  const edge = await rgba(data, 32, 32).png().toBuffer();
  const run = async (adjust) => (await editPhoto(edge, { adjust, export: png })).bytes;
  const blur = await raw(await run({ blur: 1.2 }));
  const sharpEdge = await raw(await run({ blur: 1.2, sharpen: 1 }));
  assert(blur[15 * 128] > 64 && blur[16 * 128] < 255);
  assert(sharpEdge[16 * 128] - sharpEdge[15 * 128] > blur[16 * 128] - blur[15 * 128]);
  const vignette = await raw(await run({ vignette: 1 }));
  assert(vignette[0] < vignette[15 * 128 + 60]);
  const recipe = { grain: 0.8, seed: 0, vignette: 0.2, blur: 0.5, sharpen: 1 };
  const first = await run(recipe);
  assert.equal(digest(first), digest(await run(recipe)));
  assert.notEqual(digest(first), digest(await run({ ...recipe, seed: 1 })));
});

test("decode three formats, check alpha, metadata policy, matte, dimensions and quality", async () => {
  const data = Buffer.alloc(96 * 32 * 4, 255);
  for (let i = 0; i < 96 * 32; i++) data[4 * i + 3] = [0, 128, 255][Math.floor((i % 96) / 32)];
  const source = await rgba(data, 96, 32).withMetadata().png().toBuffer();
  for (const exp of [
    png,
    { format: "webp", lossless: true },
    { format: "webp", quality: 80 },
    { format: "jpeg", matte: "#204060", quality: 100 },
  ]) {
    const { report, bytes } = await editPhoto(source, {
      resize: { width: 48, height: 16 },
      export: exp,
    });
    const meta = await sharp(bytes).metadata();
    assert.deepEqual(
      [meta.width, meta.height, meta.format, meta.exif, meta.icc, meta.xmp],
      [48, 16, exp.format, undefined, undefined, undefined],
    );
    const decoded = await raw(bytes);
    if (exp.format === "jpeg") {
      assert.equal(report.alpha.opaque, 48 * 16);
      assert([32, 64, 96].every((v, i) => Math.abs(v - decoded[i + 16]) <= 2));
    } else assert.deepEqual([decoded[19], decoded[99], decoded[179]], [0, 128, 255]);
  }
  for (const exp of [
    { ...png, quality: 101 },
    { format: "webp", matte: "#ffffff" },
    { format: "jpeg", metadata: "keep" },
    { format: "jpeg", quality: 0 },
  ])
    await assert.rejects(editPhoto(source, { export: exp }), { code: "invalid_field" });
  await assert.rejects(
    editPhoto(source, { resize: { width: 16384, height: 16384 }, export: png }),
    { code: "dimension_limit" },
  );
  await assert.rejects(inspectPhoto(Buffer.from("<svg/>")), { code: "unsupported_image" });
});

test("supplied coverage multiplies existing alpha, never recreates transparent pixels", async () => {
  const source = await input();
  const { report } = await editPhoto(source, { export: png }, source);
  assert.deepEqual(report.alpha, { opaque: 4, transparent: 1, partial: 1 });
  const masked = await editPhoto(source, { export: png }, source);
  assert.equal((await raw(masked.bytes))[19], 64);
  await assert.rejects(
    editPhoto(source, { export: png }, await rgba(pixels.slice(0, 8), 2, 1).png().toBuffer()),
    { code: "invalid_mask" },
  );
});
