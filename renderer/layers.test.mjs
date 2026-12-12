import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { initialDocument, validateDocument } from "../runtime/src/document.mjs";
import { projectOperation } from "../runtime/src/project.mjs";
import { withComposition, hash } from "./scene.mjs";

test("locked alpha foreground stays pixel exact through a copy and background revision", async (t) => {
  const workspace = mkdtempSync(join(tmpdir(), "prism-layers-"));
  t.after(() => rmSync(workspace, { force: true, recursive: true }));
  mkdirSync(join(workspace, "assets"));
  const doc = initialDocument();
  function asset(id, ext, bytes) {
    const path = "assets/" + id + "." + ext;
    writeFileSync(join(workspace, path), bytes);
    doc.assets.push({ id, path, sha256: hash(bytes), rights: "local-only", redistribute: false });
  }
  const pixels = Buffer.alloc(64 * 80 * 3);
  const mask = Buffer.alloc(64 * 80 * 4);
  for (let i = 0; i < 64 * 80; i++) {
    const x = i % 64,
      y = Math.floor(i / 64);
    const label = x > 12 && x < 52 && y > 35 && y < 55;
    pixels.set(label ? [20, 50 + x, 80 + y] : [245, 172, 82], i * 3);
    mask[i * 4 + 3] = x >= 6 && x < 58 && y >= 2 && y < 80 ? 255 : 0;
  }
  const png = (data, channels) =>
    sharp(data, { raw: { width: 64, height: 80, channels } })
      .png()
      .toBuffer();
  asset("source", "png", await png(pixels, 3));
  asset("alpha", "png", await png(mask, 4));
  asset(
    "brand",
    "woff2",
    readFileSync(new URL("../registry/components/caret-swap/Geist-Latin.woff2", import.meta.url)),
  );
  asset(
    "mark",
    "svg",
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><circle cx="6" cy="6" r="6" fill="#121314"/></svg>',
    ),
  );
  const bounds = { width: 320, height: 200 };
  Object.assign(doc.canvas, bounds);
  doc.outputs = [{ id: "poster", ...bounds, format: "png", safe: 0.05, poster: "settled" }];
  const common = { start: 0, end: 450, locked: false };
  const subject = {
    ...common,
    id: "bottle",
    kind: "image",
    asset: "source",
    mask: "alpha",
    locked: true,
    box: { x: 200, y: 60, width: 64, height: 80 },
    shadow: { x: 8, y: 4, blur: 2, color: "#00000060" },
    reflection: { opacity: 0.5, gap: 2, fade: 0.5 },
  };
  doc.scenes[0].layers = [
    {
      ...common,
      id: "back",
      kind: "rect",
      fill: "#ffffff",
      gradient: { angle: 90, to: "#cccccc" },
      box: { x: 0, y: 0, ...bounds },
    },
    {
      ...common,
      id: "tint",
      kind: "rect",
      fill: "#804020",
      opacity: 0.5,
      blend: "multiply",
      box: { x: 0, y: 0, width: 160, height: 200 },
    },
    {
      ...common,
      id: "logo",
      kind: "image",
      asset: "mark",
      box: { x: 20, y: 20, width: 12, height: 12 },
    },
    {
      ...common,
      id: "copy",
      kind: "text",
      text: "Amber",
      fontSize: 28,
      font: "brand",
      fill: "#121314",
      box: { x: 20, y: 45, width: 135, height: 100 },
    },
    subject,
  ];
  doc.slots = [{ id: "title", layer: "copy", field: "text", type: "copy" }];
  const capture = async (document) => {
    const { result, observed } = await withComposition(
      {
        workspace,
        document,
        outputId: "poster",
        browser: {
          path: process.env.PRISM_TEST_BROWSER,
          sha256: process.env.PRISM_TEST_BROWSER_SHA256,
        },
        coreSha256: process.env.PRISM_CORE_SHA256,
      },
      ({ capture }) => capture(360),
    );
    assert.equal(observed.requests, 0);
    return sharp(result.png).removeAlpha().raw().toBuffer();
  };
  const first = await projectOperation(workspace, "project.init", { document: doc });
  const before = await capture(doc);
  const changed = await projectOperation(workspace, "project.edit", {
    base: first.revision,
    edits: [
      { id: "back", set: { fill: "#e68765" } },
      { id: "copy", set: { text: "Ambre" } },
    ],
  });
  const after = await capture((await projectOperation(workspace, "project.inspect", {})).document);
  assert.notEqual(first.revision, changed.revision);
  const pixel = (data, x, y) => [...data.subarray((320 * y + x) * 3, (320 * y + x) * 3 + 3)];
  assert.notDeepEqual(pixel(before, 202, 70), pixel(after, 202, 70));
  assert.deepEqual(pixel(before, 26, 26), [18, 19, 20]);
  assert(pixel(before, 40, 4)[0] > pixel(before, 40, 4)[1]);
  assert(pixel(before, 232, 146)[0] > pixel(before, 232, 146)[2]);
  assert(pixel(before, 262, 95)[0] < pixel(before, 275, 95)[0]);
  for (let y = 3; y < 79; y++)
    for (let x = 7; x < 57; x++) {
      const offset = (64 * y + x) * 3;
      for (const shot of [before, after])
        assert.deepEqual(pixel(shot, 200 + x, 60 + y), [...pixels.subarray(offset, offset + 3)]);
    }
  for (const settings of [
    { opacity: 0.8 },
    { blend: "multiply" },
    { keys: [{ frame: 0, property: "opacity", value: 0, ease: "out" }] },
  ]) {
    const broken = structuredClone(doc);
    Object.assign(broken.scenes[0].layers.at(-1), settings);
    assert.throws(() => validateDocument(broken), { code: "locked_layer" });
  }
  // A resampled label must use the exact same color samples with a shadow
  // as without one. A unity-scale fixture alone misses this regression.
  const scaled = structuredClone(doc);
  const product = scaled.scenes[0].layers.at(-1);
  product.box = { x: 200, y: 60, width: 44, height: 55 };
  const shaded = await capture(scaled);
  delete product.shadow;
  const reference = await capture(scaled);
  assert.notDeepEqual(pixel(shaded, 244, 92), pixel(reference, 244, 92));
  for (let y = 65; y < 111; y++)
    for (let x = 209; x < 235; x++) assert.deepEqual(pixel(shaded, x, y), pixel(reference, x, y));
  subject.mask = "mark";
  await assert.rejects(capture(doc), { code: "mask_dimensions:bottle" });
});
