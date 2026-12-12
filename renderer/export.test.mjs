import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtempSync, realpathSync, rmSync, readdirSync, readFileSync, symlinkSync } from "node:fs";
import sharp from "sharp";
import { initialDocument } from "../runtime/src/document.mjs";
import { render } from "./export.mjs";

function setup(t) {
  const workspace = mkdtempSync(join(tmpdir(), "prism-export-"));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  const doc = initialDocument();
  Object.assign(doc.canvas, { width: 320, height: 180, frames: 18 });
  doc.posters[0].frame = 12;
  const scene = doc.scenes[0];
  scene.end = 18;
  const layer = scene.layers[0];
  layer.end = 18;
  layer.keys[1].frame = 9;
  layer.box = { x: 100, y: 30, width: 120, height: 120 };
  doc.outputs.forEach((o) => Object.assign(o, { width: 320, height: 180 }));
  const tool = (name) => ({
    path: realpathSync(process.env["PRISM_" + name]),
    sha256: process.env["PRISM_" + name + "_SHA256"],
  });
  return {
    workspace,
    document: doc,
    browser: tool("TEST_BROWSER"),
    coreSha256: process.env.PRISM_CORE_SHA256,
    ffmpeg: tool("FFMPEG"),
    ffprobe: tool("FFPROBE"),
  };
}

test("same adapter produces a clean PNG and 18-frame H.264 with a matching named frame", async (t) => {
  const options = setup(t);
  const still = await render({ ...options, outputId: "frame" });
  const progress = [];
  const clip = await render({
    ...options,
    outputId: "reel",
    onProgress: (p) => progress.push(p.completed),
  });
  assert.deepEqual(
    progress,
    Array.from({ length: 18 }, (_, i) => i + 1),
  );
  assert.equal(clip.stream.nb_read_frames, "18");
  assert.equal(clip.stream.avg_frame_rate, "30/1");
  assert.equal(clip.stream.codec_name, "h264");
  assert.equal(clip.preencode[0].frame, 12);
  assert.equal(clip.preencode[0].sha256, still.sha256);
  assert.deepEqual(clip.observed, { requests: 0, navigations: 0, extraTargets: 0, violations: 0 });
  assert.equal(clip.cost_usd, 0);
  const actual = await sharp(readFileSync(join(options.workspace, still.path)))
    .removeAlpha()
    .raw()
    .toBuffer();
  const expected = Buffer.alloc(320 * 180 * 3);
  for (let y = 0; y < 180; y++)
    for (let x = 0; x < 320; x++)
      expected.writeUIntBE(
        x >= 100 && x < 220 && y >= 30 && y < 150 ? 0xf1ae72 : 0x19283a,
        (y * 320 + x) * 3,
        3,
      );
  assert.ok(actual.equals(expected), "all pixels match the authored artwork with no overlay");
  assert.equal(readdirSync(join(options.workspace, "renders")).length, 2);
  await assert.rejects(render({ ...options, outputId: "frame" }), { code: "output_exists" });
  t.diagnostic(JSON.stringify({ still: still.sha256, movie: clip.sha256, stream: clip.stream }));
});

test("cancel mid-render, leave no partial files and refuse redirected output", async (t) => {
  const opts = setup(t);
  const abort = new AbortController();
  await assert.rejects(
    render({ ...opts, outputId: "reel", signal: abort.signal, onProgress: () => abort.abort() }),
    { name: "AbortError" },
  );
  const dir = join(opts.workspace, "renders");
  assert.deepEqual(readdirSync(dir), []);
  rmSync(dir, { recursive: true });
  symlinkSync(opts.workspace, dir);
  await assert.rejects(render({ ...opts, outputId: "frame" }), { code: "unsafe_output" });
});
