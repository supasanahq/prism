// Decode the final movie, including both sides of each cut, with the reviewed FFmpeg.
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import sharp from "sharp";

const frames = [0, 60, 149, 150, 210, 299, 300, 360, 449];
const hash = (data) => createHash("sha256").update(data).digest("hex");
const binary = realpathSync(process.env.PRISM_FFMPEG);
assert.equal(hash(readFileSync(binary)), process.env.PRISM_FFMPEG_SHA256);
const pad = (n) => String(n).padStart(2, "0");
const label = (frame) =>
  "00:" + pad(Math.floor(frame / 30)) + ":" + pad(frame % 30) + "     /     " + frame;
const width = 270,
  height = 480;
const levels = [];
for (const prefix of ["", "revised-"]) {
  const receipt = JSON.parse(readFileSync("receipts/" + prefix + "reel.json", "utf8"));
  assert.match(receipt.path, /^renders\/reel-[a-f0-9]{64}\.mp4$/);
  assert.equal(hash(readFileSync(receipt.path)), receipt.sha256);
  const decode = (args) =>
    execFileSync(
      binary,
      [
        "-nostdin",
        "-v",
        "error",
        "-xerror",
        "-protocol_whitelist",
        "file",
        "-f",
        "mov",
        "-i",
        receipt.path,
        ...args,
        "pipe:1",
      ],
      { maxBuffer: 8 * 1024 * 1024, timeout: 60000 },
    );
  const pics = decode([
    "-an",
    "-vf",
    "select='" + frames.map((n) => "eq(n," + n + ")").join("+") + "',scale=270:480",
    "-fps_mode",
    "vfr",
    "-pix_fmt",
    "rgb24",
    "-f",
    "rawvideo",
  ]);
  const size = width * height * 3;
  assert.equal(pics.length, frames.length * size);
  const layers = [];
  for (const [i, frame] of frames.entries()) {
    const top = 16 + Math.floor(i / 3) * (height + 56),
      left = 16 + (i % 3) * (width + 16);
    const input = await sharp(pics.subarray(i * size, (i + 1) * size), {
      raw: { width, height, channels: 3 },
    })
      .png()
      .toBuffer();
    layers.push({ input, left, top });
    layers.push({
      input: {
        text: {
          text: '<span foreground="#42231b">' + label(frame) + "</span>",
          font: "Geist 17",
          fontfile: realpathSync("assets/geist.ttf"),
          rgba: true,
        },
      },
      left,
      top: top + height + 12,
    });
  }
  const sheet = await sharp({
    create: { width: 874, height: 1624, channels: 3, background: "#f6f1e7" },
  })
    .composite(layers)
    .png()
    .toBuffer();
  writeFileSync("receipts/" + prefix + "sheet.png", sheet, { flag: "wx" });

  const audio = decode(["-vn", "-ac", "2", "-ar", "48000", "-f", "f32le"]);
  assert(audio.length >= 15 * 48000 * 8);
  let energy = 0,
    peak = 0,
    samples = 0;
  for (let i = 0; i < audio.length; i += 4) {
    const value = audio.readFloatLE(i);
    peak = Math.max(peak, Math.abs(value));
    const local = (i / (48000 * 8)) % 5;
    if (local > 0.1 && local < 0.8) {
      energy += value * value;
      samples++;
    }
  }
  assert(peak > 0.01 && peak < 1);
  levels.push({ revision: receipt.revision, peak, music_db: 10 * Math.log10(energy / samples) });
}
console.log(JSON.stringify(levels, null, 2));
assert(Math.abs(levels[1].music_db - levels[0].music_db + 6) < 0.25);
