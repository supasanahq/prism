import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { hash } from "./scene.mjs";
import { validateDocument } from "../runtime/src/document.mjs";
import { mixAudio } from "./audio.mjs";
import { soundFixture } from "./sound-fixture.mjs";
import { render } from "./export.mjs";

function amplitude(bytes, frequency, start) {
  let s = 0,
    c = 0;
  for (let i = 0; i < 2400; i++) {
    const v = bytes.readFloatLE((i + start) * 8),
      angle = (2 * Math.PI * frequency * i) / 48000;
    s += v * Math.sin(angle);
    c += v * Math.cos(angle);
  }
  return Math.hypot(s, c) / 1200;
}

test("gain, fades, marker alignment, ducking, localization and peak normalization", async (t) => {
  const { workspace, doc, options, output } = soundFixture(t);
  const first = await mixAudio(options, output);
  const { bytes, report } = first;
  assert.equal(report.samples, 48000);
  assert.equal(report.tracks[0].trim_samples, 4800);
  assert.equal(report.tracks[1].start_sample, 14400);
  assert.equal(report.tracks[1].end_sample, 33600);
  assert.equal(report.tracks.length, 2);
  const level = amplitude(bytes, 200, 6000);
  assert(level > 0.13 && level < 0.15);
  assert(amplitude(bytes, 200, 0) < level / 2);
  assert(amplitude(bytes, 200, 45600) < level / 2);
  assert(Math.abs(20 * Math.log10(amplitude(bytes, 200, 21000) / level) + 12) < 0.02);
  assert(amplitude(bytes, 800, 21000) > 0.18);
  assert(amplitude(bytes, 800, 6000) < 0.001);
  doc.tracks[0].gainDb = -12;
  const quieter = await mixAudio(options, output);
  assert(Math.abs(20 * Math.log10(amplitude(quieter.bytes, 200, 6000) / level) + 6) < 0.02);
  assert.deepEqual(quieter.report.tracks[1], report.tracks[1]);
  output.locale = "fr";
  output.mix.peakDb = -3;
  const replacement = await mixAudio(options, output);
  assert.equal(replacement.report.tracks[1].id, "replacement");
  assert(amplitude(replacement.bytes, 600, 21000) > 0.5);
  assert(amplitude(replacement.bytes, 800, 21000) < 0.001);
  assert(Math.abs(replacement.report.peak_db + 3) < 0.00001);
  for (const a of doc.assets) assert.equal(hash(readFileSync(join(workspace, a.path))), a.sha256);
  doc.markers[0].frame++;
  assert.throws(() => validateDocument(doc), { code: "sync_mismatch" });
});
test("reject speech overrun with exact samples and no output, then decode synchronized H.264 and AAC", async (t) => {
  const { workspace, options, output } = soundFixture(t);
  output.locale = "de";
  await assert.rejects(render(options), {
    code: "speech_overrun",
    field: "track.overrun.end",
    remedy: /4800 samples.*0.100000 s.*3 frames/,
  });
  assert.deepEqual(readdirSync(join(workspace, "renders")), []);
  output.locale = "en";
  const receipt = await render(options);
  assert.equal(receipt.sound.codec_name, "aac");
  assert.equal(receipt.stream.nb_read_frames, "30");
  assert.equal(Number(receipt.sound.start_time), 0);
  assert.equal(Number(receipt.stream.start_time), 0);
  assert(Math.abs(Number(receipt.sound.duration) - 1) < 0.001);
  const audio = execFileSync(options.ffmpeg.path, [
    "-nostdin",
    "-v",
    "error",
    "-protocol_whitelist",
    "file",
    "-i",
    join(workspace, receipt.path),
    "-map",
    "0:a:0",
    "-f",
    "f32le",
    "pipe:1",
  ]);
  assert(amplitude(audio, 800, 21000) > 0.16);
  assert(amplitude(audio, 800, 6000) < 0.01);
  assert(amplitude(audio, 200, 21000) < amplitude(audio, 200, 6000) / 2);
});
test("clipping, missing locale and missing required audio never fall back to silence", async (t) => {
  const { doc, options, output } = soundFixture(t);
  doc.tracks[0].gainDb = 24;
  await assert.rejects(mixAudio(options, output), { code: "audio_clipping" });
  delete output.locale;
  await assert.rejects(mixAudio(options, output), { code: "missing_locale" });
  doc.tracks = [];
  await assert.rejects(mixAudio(options, output), { code: "missing_audio" });
});
