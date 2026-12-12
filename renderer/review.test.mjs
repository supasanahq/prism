import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { encodeWav } from "../packages/cli/src/whisper/wav.test-helpers.ts";
import { inspectMedia } from "./review.mjs";
import { soundFixture } from "./sound-fixture.mjs";
import { render } from "./export.mjs";
import { hash } from "./scene.mjs";

function add(scene, id, ext, bytes) {
  const path = "assets/" + id + "." + ext;
  writeFileSync(join(scene.workspace, path), bytes);
  scene.doc.assets.push({
    id,
    path,
    sha256: hash(bytes),
    rights: "local-only",
    redistribute: false,
  });
}
test("checks decoded coverage, streams, format and dimension tolerances", async (t) => {
  const scene = soundFixture(t);
  const png = await sharp({
    create: { width: 160, height: 90, channels: 3, background: "#d7a219" },
  })
    .png()
    .toBuffer();
  add(scene, "flat", "png", png);
  const report = await inspectMedia(scene.options, {
    asset: "flat",
    expect: {
      transparent: true,
      width: 161,
      height: 90,
      aspect: 1.778,
      format: "png",
      video: false,
      audio: false,
    },
  });
  assert.equal(report.asset.sha256, hash(png));
  assert.deepEqual(
    report.checks.filter((row) => !row.passed).map((row) => row.name),
    ["transparent", "width"],
  );
  assert.equal(report.failures, 2);
  assert.equal(report.creative_review, "unassessed");
  await assert.rejects(
    inspectMedia(scene.options, { asset: "flat", expect: { filename: "bad" } }),
    { code: "invalid_review" },
  );
});
test("distinguishes present but silent speech, clipping and timing failures", async (t) => {
  const scene = soundFixture(t);
  const samples = new Float32Array(48000);
  samples.fill(0.25, 0, 9600);
  samples.fill(0.2, 33600);
  samples[720] = 1;
  add(scene, "line", "wav", encodeWav(samples, 48000));
  const report = await inspectMedia(scene.options, {
    asset: "line",
    expect: { audio: true, duration_ms: 1024, speech: [{ start_ms: 0, end_ms: 1000 }] },
  });
  const row = (name) => report.checks.find((c) => c.name === name);
  assert.equal(row("duration_ms").passed, true);
  assert.equal(row("audio").passed, true);
  assert.equal(row("clipping").actual.first_ms, 15);
  assert.equal(row("clipping").severity, "warning");
  assert.deepEqual(row("audibility").actual.silent, [{ start_ms: 200, end_ms: 700 }]);
  assert.equal(report.failures, 1);
});
test("checks rendered timing, captions and the exact local layout with pinned fonts", async (t) => {
  const scene = soundFixture(t);
  const { options, doc, output, font, workspace } = scene;
  const clip = await render(options);
  add(scene, "movie", "mp4", readFileSync(join(workspace, clip.path)));
  const report = await inspectMedia(options, {
    asset: "movie",
    expect: {
      video: true,
      audio: true,
      width: 320,
      height: 180,
      duration_ms: 975,
      fps: 30.02,
      format: "mp4",
    },
  });
  assert.deepEqual(
    report.checks.filter((row) => !row.passed).map((row) => row.name),
    ["fps"],
  );
  output.subtitles = { mode: "sidecar" };
  doc.captions = [
    { id: "cue", locale: "en", start: 9, end: 21, text: "Sunlight", voice: "narration" },
  ];
  const title = {
    kind: "text",
    id: "headline",
    font: font(),
    fontSize: 24,
    fill: "#442234",
    text: "Light",
    box: { x: 30, y: 20, width: 240, height: 80 },
    safe: true,
    start: 0,
    end: 30,
    locked: false,
  };
  doc.scenes[0].layers.push(title);
  const check = () => inspectMedia(options, { output: "spot", frames: [12], asset: "spoken" });
  const audit = await check();
  assert.equal(audit.checks.find((c) => c.name === "font_readiness").passed, true);
  assert.equal(audit.checks.find((c) => c.name === "subtitle_timing").passed, false);
  const contrast = audit.checks.find((c) => c.name === "contrast");
  assert.equal(contrast.layer, "headline");
  assert.equal(contrast.severity, "warning");
  assert.ok(contrast.actual >= 1 && contrast.actual < 1.1);
  title.fill = "#ffffff";
  title.box.x = 0;
  assert.equal((await check()).checks.at(-1).name, "unsafe_area");
  title.box.x = 30;
  title.text = "a very long line ".repeat(20);
  assert.equal((await check()).checks.at(-1).name, "text_overflow");
  title.text = "Short";
  const face = doc.assets.find((a) => a.id === "face");
  const invalid = Buffer.from("wOF2malformed");
  writeFileSync(join(workspace, face.path), invalid);
  face.sha256 = hash(invalid);
  assert.equal((await check()).checks.at(-1).name, "invalid_font");
});
