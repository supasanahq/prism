import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { soundFixture } from "./sound-fixture.mjs";
import { render } from "./export.mjs";
import { hash } from "./scene.mjs";

test("WebM keeps an alpha channel and 48 kHz Opus, GIF requires silence", async (t) => {
  const { workspace, doc, output, options } = soundFixture(t);
  doc.canvas.background = "#00000000";
  const plate = doc.scenes[0].layers[0];
  plate.box = { x: 100, y: 30, width: 120, height: 120 };
  plate.keys = [
    { frame: 0, property: "x", value: 0, ease: "linear" },
    { frame: 29, property: "x", value: 80, ease: "out" },
  ];
  output.format = "webm";
  output.alpha = true;
  const webm = await render(options);
  assert.equal(webm.stream.nb_read_frames, "30");
  assert.equal(webm.stream.codec_name, "vp9");
  assert.equal(webm.sound.codec_name, "opus");
  assert.equal(webm.sound.sample_rate, "48000");
  const rgba = execFileSync(options.ffmpeg.path, [
    "-nostdin",
    "-v",
    "error",
    "-protocol_whitelist",
    "file",
    "-c:v",
    "libvpx-vp9",
    "-i",
    join(workspace, webm.path),
    "-frames:v",
    "1",
    "-pix_fmt",
    "rgba",
    "-f",
    "rawvideo",
    "pipe:1",
  ]);
  assert.equal(rgba[3], 0);
  assert.equal(rgba[(320 * 90 + 160) * 4 + 3], 255);
  output.format = "gif";
  await assert.rejects(render(options), { code: "unsupported_alpha" });
  delete output.alpha;
  await assert.rejects(render(options), { code: "unsupported_audio" });
  delete output.mix;
  output.audio = "none";
  doc.canvas.background = "#ffffff";
  const gif = await render(options);
  assert.equal(gif.stream.codec_name, "gif");
  assert.equal(gif.sound, undefined);
  assert.equal(gif.stream.nb_read_frames, "30");
  assert.equal(gif.duration_seconds, 1);
  assert.equal(gif.alpha, false);
  assert.equal(readFileSync(join(workspace, gif.path)).toString("ascii", 0, 6), "GIF89a");
});
test("abort a real encoding child and guard existing files with a checked hash", async (t) => {
  const { workspace, doc, output, options } = soundFixture(t);
  output.audio = "none";
  delete output.mix;
  doc.tracks = [];
  const first = await render(options);
  const target = join(workspace, first.path);
  const signal = new AbortController();
  let child;
  await assert.rejects(
    render({
      ...options,
      replace: first.sha256,
      signal: signal.signal,
      onEncoderStart: (pid) => {
        child = pid;
        signal.abort();
      },
    }),
    { name: "AbortError" },
  );
  assert(Number.isInteger(child) && child > 0);
  assert.throws(() => process.kill(child, 0), { code: "ESRCH" });
  assert.equal(hash(readFileSync(target)), first.sha256);
  assert.equal(readdirSync(join(workspace, "renders")).length, 1);
  await assert.rejects(render({ ...options, replace: "0".repeat(64) }), { code: "output_changed" });
  const updated = await render({ ...options, replace: first.sha256 });
  assert.equal(updated.replaced_sha256, first.sha256);
  assert.equal(hash(readFileSync(target)), updated.sha256);
  await assert.rejects(
    render({
      ...options,
      replace: updated.sha256,
      onProgress: ({ completed }) => {
        if (completed === 2) writeFileSync(target, "concurrent change");
      },
    }),
    { code: "output_changed" },
  );
  assert.equal(readFileSync(target, "utf8"), "concurrent change");
});
