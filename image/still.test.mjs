import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { still } from "./still.mjs";
import { decode } from "./photo.mjs";

function solid(width, height, rgba = [101, 51, 201, 255]) {
  return { data: Buffer.alloc(width * height * 4, Buffer.from(rgba)), width, height };
}
function maskRow(...alpha) {
  const img = solid(alpha.length, 1, [255, 255, 255, 255]);
  for (const [i, a] of alpha.entries()) img.data[i * 4 + 3] = a;
  return img;
}
async function pixels(result) {
  return (await decode((await result).bytes)).image;
}
const alphaPixels = async (result) =>
  [...(await pixels(result)).data].filter((_, i) => i % 4 === 3);
const rectangle = (x, y, width, height) => ({ kind: "rect", x, y, width, height });

test("oriented source bounds and pixel-centered ellipse, no source metadata in the upload", async () => {
  const source = solid(7, 5);
  source.data[0] = 15;
  const bytes = await sharp(source.data, { raw: { width: 7, height: 5, channels: 4 } })
    .withMetadata({ orientation: 6 })
    .png()
    .toBuffer();
  const { image: oriented } = await decode(bytes);
  const prepared = await still(oriented, { op: "prepare" });
  const result = await decode(prepared.bytes);
  assert.deepEqual(result.image, oriented);
  assert.equal(result.meta.exif, undefined);
  const shape = { kind: "ellipse", x: 1, y: 2, width: 4, height: 4 };
  const { report } = await still(oriented, { op: "select", shape });
  assert.deepEqual(report.selection, {
    bounds: { x: 1, y: 2, width: 4, height: 4 },
    selected_pixels: 12,
    blended_pixels: 0,
    protected_pixels: 23,
    locked_pixels: 0,
  });
  await assert.rejects(still(oriented, { op: "select", shape: { ...shape, x: 2 } }), {
    code: "crop_bounds",
  });
});

test("an opening in a handle stays transparent and selections remain reusable", async () => {
  const src = solid(7, 7);
  const select = (options, inputs) => still(src, { op: "select", ...options }, inputs);
  const mask = await pixels(select({ shape: rectangle(1, 1, 5, 5) }));
  const other = await pixels(select({ shape: rectangle(2, 2, 3, 3) }));
  const hole = await select({ combine: "subtract" }, { mask, other });
  assert.equal(hole.report.selection.selected_pixels, 16);
  assert.equal((await pixels(hole)).data[4 * 24 + 3], 0);
  assert.equal(
    (await select({ combine: "intersect" }, { mask, other })).report.selection.selected_pixels,
    9,
  );
  assert.deepEqual(
    await pixels(select({ combine: "add" }, { mask: await pixels(hole), other })),
    mask,
  );
  assert.deepEqual(
    await pixels(select({ combine: "subtract", shape: rectangle(2, 2, 3, 3) }, { mask })),
    await pixels(hole),
  );
  assert.equal((await select({ invert: true }, { mask })).report.selection.selected_pixels, 24);
  assert.equal((await select({ contract: 1 }, { mask })).report.selection.selected_pixels, 9);
  assert.equal((await select({ expand: 1 }, { mask: other })).report.selection.selected_pixels, 25);
  assert.equal((await select({ feather: 1 }, { mask: other })).report.selection.blended_pixels, 24);
  await assert.rejects(select({ combine: "intersect" }, { mask }), { field: "combine" });
  await assert.rejects(select({ contract: 2 }, { mask: other }), { code: "invalid_mask" });
  await assert.rejects(select({ feather: 257 }, { mask }), { field: "feather" });
});

test("a feathered edge is clipped by fractional locks after all refinements", async () => {
  const src = solid(7, 1);
  const mask = maskRow(0, 0, 0, 255, 0, 0, 0),
    lock = maskRow(0, 0, 0, 0, 1, 0, 0);
  const selected = await still(src, { op: "select", expand: 1, feather: 1 }, { mask, lock });
  assert.deepEqual(await alphaPixels(selected), [0, 85, 170, 255, 0, 85, 0]);
  assert.equal(selected.report.selection.locked_pixels, 1);
  const binary = await pixels(
    still(src, { op: "provider-mask" }, { mask: await pixels(selected), lock }),
  );
  assert.deepEqual(
    [...binary.data].filter((_, i) => i % 4 === 0),
    [0, 255, 255, 255, 0, 255, 0],
  );
  for (let i = 0; i < binary.data.length; i += 4) {
    assert.equal(binary.data[i], binary.data[i + 1]);
    assert.equal(binary.data[i], binary.data[i + 2]);
    assert.equal(binary.data[i + 3], 255);
  }
  assert.deepEqual(mask, maskRow(0, 0, 0, 255, 0, 0, 0));
});

test("explicit grayscale imports, opaque and blank responses, source alpha applied once", async () => {
  const src = solid(4, 1, [241, 10, 35, 128]);
  const mask = solid(4, 1);
  mask.data = Buffer.from([0, 0, 0, 255, 80, 80, 80, 255, 128, 128, 128, 255, 255, 255, 255, 255]);
  const selected = await pixels(still(src, { op: "select", mode: "gray" }, { mask }));
  const cutout = await pixels(still(src, { op: "cutout" }, { mask: selected }));
  assert.deepEqual(
    [...cutout.data],
    [241, 10, 35, 0, 241, 10, 35, 80, 241, 10, 35, 128, 241, 10, 35, 128],
  );
  await assert.rejects(still(src, { op: "select" }, { mask }), { code: "invalid_mask" });
  await assert.rejects(still(src, { op: "select", mode: "gray" }, { mask: src }), {
    code: "invalid_mask",
  });
  await assert.rejects(still(src, { op: "cutout" }, { mask: maskRow(0, 0, 0, 0) }), {
    code: "invalid_mask",
  });
  await assert.rejects(still(src, { op: "select" }, { mask: maskRow(0, 255) }), {
    code: "dimension_mismatch",
  });
});

test("decode the true final pixels, detect even a one-bit change in a locked area", async () => {
  const src = solid(4, 1, [255, 0, 0, 255]),
    candidate = solid(4, 1, [0, 0, 255, 255]);
  const mask = maskRow(0, 128, 255, 255),
    lock = maskRow(0, 0, 0, 32);
  const composite = await still(src, { op: "composite" }, { mask, lock, candidate });
  const result = await pixels(composite);
  assert.deepEqual(
    [...result.data],
    [255, 0, 0, 255, 127, 0, 128, 255, 0, 0, 255, 255, 255, 0, 0, 255],
  );
  assert.deepEqual(composite.report.comparison, {
    changed_pixels: 2,
    changed_protected_pixels: 0,
    passed: true,
    bounds: null,
  });
  result.data[12]--;
  const damaged = await still(src, { op: "compare" }, { mask, lock, candidate: result });
  assert.deepEqual(damaged.report.comparison, {
    changed_pixels: 3,
    changed_protected_pixels: 1,
    passed: false,
    bounds: { x: 3, y: 0, width: 1, height: 1 },
  });
  const map = await pixels(damaged);
  assert.equal(map.data.readUInt32BE(12), 0xff0000ff);
  assert.equal(map.data.readUInt32BE(8), 0x00ffffff);
  await assert.rejects(still(src, { op: "composite" }, { candidate }), { code: "invalid_mask" });
  await assert.rejects(still(src, { op: "composite", redraw: true }, { lock, candidate }), {
    field: "redraw",
  });
  assert.deepEqual(
    await pixels(still(src, { op: "composite", redraw: true }, { candidate })),
    candidate,
  );
});

test("previews show overlays, exact crops, seams, background and bounded thumbnails", async () => {
  const src = solid(48, 20);
  const candidate = solid(48, 20, [0, 0, 255, 255]);
  const mask = await pixels(still(src, { op: "select", shape: rectangle(30, 0, 10, 20) }));
  const view = (name, options = {}, inputs = { mask }) =>
    pixels(still(src, { op: "preview", view: name, ...options }, inputs));
  assert.deepEqual(
    await view("original", { region: { x: 1, y: 2, width: 7, height: 5 } }, {}),
    solid(7, 5),
  );
  const thumb = await view("original", { maxSide: 24 }, {});
  assert.deepEqual([thumb.width, thumb.height], [24, 10]);
  assert.equal((await view("overlay")).data[30 * 4], 178);
  assert.equal((await view("seam")).data.readUInt32BE(30 * 4), 0x00ffffff);
  assert.equal((await view("light")).data.readUInt32BE(0), 0xffffffff);
  assert.equal((await view("dark")).data.readUInt32BE(0), 0x000000ff);
  const checker = await view("checker");
  assert.notEqual(checker.data[0], checker.data[16 * 4]);
  const scene = await view("background", {}, { mask, candidate });
  assert.equal(scene.data.readUInt32BE(0), 0x0000ffff);
  assert.equal(scene.data.readUInt32BE(31 * 4), src.data.readUInt32BE(31 * 4));
  await assert.rejects(view("seam", { region: { x: 47, y: 1, width: 3, height: 1 } }), {
    code: "crop_bounds",
  });
  await assert.rejects(view("background"), { field: "candidate" });
});
