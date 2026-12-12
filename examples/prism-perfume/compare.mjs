// Run from the trusted sample working directory, with the same pinned Chromium and core.
// Verify recaptures against pre-encode hashes. Never compare the label to a lossy codec.
import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import sharp from "sharp";
import { hash, withComposition } from "../../renderer/scene.mjs";
import { documentHash, validateDocument } from "../../runtime/src/document.mjs";

const workspace = realpathSync(".");
const browser = {
  path: realpathSync(process.env.PRISM_TEST_BROWSER),
  sha256: process.env.PRISM_TEST_BROWSER_SHA256,
};
const coreSha256 = process.env.PRISM_CORE_SHA256;
const receipt = (name) => JSON.parse(readFileSync("receipts/" + name + ".json", "utf8"));
const initial = validateDocument(receipt("inspect").document);
// The reference comes from the approved input and is independent of the edit receipts.
assert.deepEqual(initial, JSON.parse(readFileSync("inputs/project.json", "utf8")));
const approved = JSON.parse(readFileSync("approved.json", "utf8"));
for (const asset of initial.assets) {
  const entry = approved.find((item) => item.path === asset.path);
  assert.equal(entry?.sha256, asset.sha256);
  assert.equal(hash(readFileSync(asset.path)), asset.sha256);
}
const expected = structuredClone(initial);
const elements = [...expected.scenes.flatMap((scene) => scene.layers), ...expected.tracks];
for (const { id, set } of JSON.parse(readFileSync("inputs/revise.json", "utf8"))) {
  const target = elements.find((item) => item.id === id);
  assert(target && !target.locked);
  Object.assign(target, set);
}
assert.deepEqual(expected, receipt("revised-inspect").document);
assert.equal(elements.find((item) => item.id === "close-title").text, "À la nuit tombée");
const review = [];
const zero = { requests: 0, violations: 0, extraTargets: 0, navigations: 0 };

async function capture(document, outputId, frames) {
  const results = [];
  for (const frame of frames) {
    const { result, observed } = await withComposition(
      { workspace, document, browser, coreSha256, outputId },
      async ({ capture }) => capture(frame),
    );
    assert.deepEqual(observed, zero);
    results.push(result);
  }
  return results;
}
const rgb = (png) => sharp(png).ensureAlpha().raw().toBuffer();
// Compare all channels inside the translated and scaled silhouette. Remove a four-pixel
// border from the coverage map to exclude antialiased edge blends.
function interior(reference, actual, width, height) {
  const stride = width + 1;
  const integral = new Uint32Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let count = 0;
    for (let x = 0; x < width; x++) {
      if (reference[4 * (y * width + x) + 3] !== 255) count++;
      integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1] + count;
    }
  }
  let tested = 0,
    changed = 0;
  for (let y = 4; y < height - 4; y++)
    for (let x = 4; x < width - 4; x++) {
      const a = (y - 4) * stride + x - 4;
      const b = (y + 5) * stride + x - 4;
      if (integral[b + 9] - integral[b] - integral[a + 9] + integral[a]) continue;
      tested++;
      const i = 4 * (y * width + x);
      if (reference.readUInt32LE(i) !== actual.readUInt32LE(i)) changed++;
    }
  assert(tested > 200000, "Insufficient opaque coverage");
  return { tested, changed };
}
const subject = structuredClone(initial);
subject.canvas.background = "#00000000";
subject.slots = [];
for (const scene of subject.scenes) {
  scene.layers = scene.layers.filter((layer) => layer.asset === "product");
  const [product] = scene.layers;
  assert(product.locked && product.mask === "mask");
  delete product.shadow;
}
validateDocument(subject);
const frames = [0, 60, 149, 150, 210, 299, 300, 360, 449];
for (const [id, positions] of [
  ["poster", [360]],
  ["reel", frames],
]) {
  const references = await capture(subject, id, positions);
  for (const prefix of ["", "revised-"]) {
    const doc = validateDocument(receipt(prefix + "inspect").document);
    assert.deepEqual(doc.assets, initial.assets);
    const result = receipt(prefix + id);
    assert.equal(result.revision, documentHash(doc));
    assert.deepEqual(result.observed, zero);
    assert.equal(result.cost_usd, 0);
    assert.equal(result.uploads, false);
    assert.equal(
      result.path,
      "renders/" + id + "-" + result.revision + "." + (id === "reel" ? "mp4" : "png"),
    );
    assert.equal(hash(readFileSync(result.path)), result.sha256);
    const shots = await capture(doc, id, positions);
    for (const [j, frame] of positions.entries()) {
      const shot = shots[j];
      assert.equal(shot.sha256, result.preencode.find((item) => item.frame === frame).sha256);
      const mark = shot.bounds.find((b) => b.id.endsWith("-mark"));
      assert(mark && mark.opacity === 1);
      const widths = id === "poster" ? [100, 80] : [120, 90];
      assert.equal(mark.width, widths[prefix ? 1 : 0]);
      const proof = interior(
        await rgb(references[j].png),
        await rgb(shot.png),
        result.width,
        result.height,
      );
      review.push({ revision: result.revision, id, frame, mark_width: mark.width, ...proof });
    }
  }
}
for (const prefix of ["", "revised-"]) {
  const still = receipt(prefix + "frame");
  const movie = receipt(prefix + "reel");
  assert.deepEqual(still.observed, zero);
  assert.equal(still.revision, movie.revision);
  assert.equal(still.path, "renders/frame-" + still.revision + ".png");
  assert.equal(hash(readFileSync(still.path)), movie.preencode.find((s) => s.frame === 360).sha256);
  assert.equal(movie.frames, 450);
  assert.equal(movie.duration_seconds, 15);
  assert.equal(movie.stream.nb_read_frames, "450");
  assert.equal(movie.stream.avg_frame_rate, "30/1");
  assert.equal(movie.sound.codec_name, "aac");
  assert.equal(movie.captions.count, 3);
  assert.equal(hash(readFileSync(movie.path + ".vtt")), movie.captions.sidecar.sha256);
}
const before = receipt("reel"),
  after = receipt("revised-reel");
assert.equal(before.captions.sidecar.sha256, after.captions.sidecar.sha256);
const bed = (movie) => movie.mix.tracks.find((track) => track.id === "bed");
const narration = (movie) => movie.mix.tracks.filter((track) => track.id !== "bed");
assert.deepEqual(narration(before), narration(after));
const musicDelta = bed(after).rms_db - bed(before).rms_db;
assert(Math.abs(musicDelta + 6) < 0.01);
const tested = review.reduce((n, r) => n + r.tested, 0);
const changed = review.reduce((n, r) => n + r.changed, 0);
console.log(JSON.stringify({ review, tested, changed, musicDelta }, null, 2));
assert.equal(changed, 0);
