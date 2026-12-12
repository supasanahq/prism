import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import sharp from "sharp";
import { soundFixture } from "./sound-fixture.mjs";
import { hash } from "./scene.mjs";
import { inspectFrames } from "./review-frames.mjs";

test("locates a single damaged label at 4.2 s, masks surrounding changes and saves a local sheet", async (t) => {
  const { workspace, doc, options } = soundFixture(t);
  const asset = (id, ext, bytes) => {
    const path = "assets/" + id + "." + ext;
    if (bytes) writeFileSync(join(workspace, path), bytes);
    doc.assets.push({
      id,
      path,
      sha256: hash(readFileSync(join(workspace, path))),
      rights: "local-only",
      redistribute: false,
    });
  };
  for (const id of ["master", "candidate"]) {
    const filters =
      id === "master"
        ? ""
        : ",drawbox=x=44:y=32:w=18:h=10:c=white:t=fill:enable='eq(n,42)',drawbox=x=0:y=0:w=12:h=8:c=white:t=fill";
    execFileSync(options.ffmpeg.path, [
      "-nostdin",
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=black:s=160x90:r=10:d=5" + filters,
      "-c:v",
      "libx264",
      "-crf",
      "0",
      "-pix_fmt",
      "yuv420p",
      join(workspace, "assets", id + ".mp4"),
    ]);
    asset(id, "mp4");
  }
  const mask = Buffer.alloc(160 * 90 * 4);
  for (let y = 20; y < 60; y++) for (let x = 30; x < 80; x++) mask[(y * 160 + x) * 4 + 3] = 255;
  asset(
    "keep",
    "png",
    await sharp(mask, { raw: { width: 160, height: 90, channels: 4 } })
      .png()
      .toBuffer(),
  );
  const params = {
    asset: "candidate",
    reference: "master",
    frames: [41, 42, 43],
    sheet: true,
    mask: "keep",
  };
  const report = await inspectFrames(options, params);
  assert.equal(report.failures, 1);
  assert.deepEqual(
    report.frames.map((f) => f.diff.changed),
    [0, 180, 0],
  );
  assert.equal(report.frames[1].at_ms, 4200);
  assert.equal(report.frames[1].diff.tested, 2000);
  assert.deepEqual(report.frames[1].diff.bounds, { x: 44, y: 32, width: 18, height: 10 });
  assert.equal(report.cost_usd, 0);
  assert.equal(report.uploads, false);
  assert.deepEqual(report.sheet.observed, {
    requests: 0,
    navigations: 0,
    extraTargets: 0,
    violations: 0,
  });
  const data = readFileSync(join(workspace, report.sheet.path));
  assert.equal(hash(data), report.sheet.sha256);
  const meta = await sharp(data).metadata();
  assert.equal(meta.width, 1072);
  assert.equal(meta.height, 312);
  for (const invalid of [
    { frames: [50] },
    { frames: [2, 1] },
    { region: { x: 150, y: 4, width: 30, height: 1 } },
    { threshold: 255 },
  ])
    await assert.rejects(inspectFrames(options, { ...params, ...invalid }), {
      code: "invalid_review",
    });
  for (const file of doc.assets)
    assert.equal(hash(readFileSync(join(workspace, file.path))), file.sha256);
});
