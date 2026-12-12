import { test } from "node:test";
import assert from "node:assert/strict";
import { initialDocument, documentHash, validateDocument, canonical } from "../src/document.mjs";
import example from "../contracts/example.prism.json" with { type: "json" };
test("round-trip and reorder all project fields without changing the source hash", () => {
  const doc = initialDocument();
  assert.deepEqual(doc, example);
  assert.deepEqual(validateDocument(JSON.parse(canonical(doc))), doc);
  assert.equal(documentHash(Object.fromEntries(Object.entries(doc).reverse())), documentHash(doc));
  doc.scenes[0].layers[0].fill = "#123456";
  assert.notEqual(documentHash(doc), documentHash(example));
  assert.equal(initialDocument().scenes[0].layers[0].fill, example.scenes[0].layers[0].fill);
});
const asset = {
  id: "photo",
  path: "assets/photo.png",
  sha256: "a".repeat(64),
  rights: "owned",
  redistribute: true,
};
test("version, shape, duplicate IDs, wrong media, path, locked slot, missing font and unsafe fields fail with a remedy", () => {
  for (const [code, mutate] of [
    ["unsupported_document", (d) => (d.version = 2)],
    ["unknown_field", (d) => (d.script = "file:///private.txt")],
    ["invalid_field", (d) => d.assets.push({ ...asset, path: "../a.png" })],
    ["unsafe_path", (d) => d.assets.push({ ...asset, path: "assets/con.png" })],
    ["invalid_rights", (d) => d.assets.push({ ...asset, rights: "local-only" })],
    ["duplicate_id", (d) => (d.outputs[1].id = "shape")],
    ["invalid_interval", (d) => (d.scenes[0].layers[0].end = 451)],
    ["invalid_keyframe", (d) => (d.scenes[0].layers[0].keys[1].frame = 450)],
    ["invalid_slot", (d) => (d.scenes[0].layers[0].locked = true)],
    ["invalid_variant", (d) => (d.scenes[0].layers[0].variants[0].output = "none")],
    ["invalid_poster", (d) => (d.posters[0].frame = 450)],
    ["missing_reference", (d) => (d.scenes[0].layers[0].kind = "text")],
    [
      "missing_reference",
      (d) => {
        d.assets.push(asset);
        d.tracks.push({
          id: "music",
          role: "music",
          asset: "photo",
          start: 0,
          end: 450,
          gainDb: 0,
        });
      },
    ],
    ["invalid_field", (d) => (d.canvas.width = Infinity)],
    ["invalid_field", (d) => (d.scenes[0].layers[0].box.width = -1)],
    ["invalid_sequence", (d) => (d.scenes[0].start = 2)],
    ["invalid_fps", (d) => (d.canvas.fps.denominator = 60)],
  ]) {
    const doc = initialDocument();
    mutate(doc);
    assert.throws(
      () => validateDocument(doc),
      (e) => e.code === code && e.field.startsWith("$") && e.remedy.length > 0,
      code,
    );
  }
});
test("frame-addressed cuts and explicit overlap", () => {
  const doc = initialDocument();
  const base = doc.scenes[0].layers[0];
  doc.scenes = [0, 150, 300].map((start, i) => ({
    id: "scene" + i,
    start,
    end: start + 150,
    layers: [{ ...base, id: i ? "panel" + i : "shape", start, end: start + 150, keys: [] }],
  }));
  validateDocument(doc);
  const [first, second] = doc.scenes;
  doc.scenes = [first, second];
  second.start = second.layers[0].start = 120;
  second.end = second.layers[0].end = doc.canvas.frames = 270;
  doc.posters[0].frame = 240;
  assert.throws(() => validateDocument(doc), { code: "invalid_sequence" });
  second.transition = { kind: "crossfade", frames: 30 };
  assert.equal(validateDocument(doc).canvas.frames / 30, 9);
});
