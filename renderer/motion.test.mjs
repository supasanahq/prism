import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { realpathSync, mkdirSync, writeFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import sharp from "sharp";
import { initialDocument, validateDocument } from "../runtime/src/document.mjs";
import { projectOperation } from "../runtime/src/project.mjs";
import { timeline, split, sourceFrame } from "../runtime/src/timeline.mjs";
import { withComposition, hash } from "./scene.mjs";
import { atTime } from "./video.mjs";

const box = { x: 0, y: 0, width: 160, height: 90 };
function setup(t, frames = 450) {
  const workspace = mkdtempSync(join(tmpdir(), "prism-motion-"));
  t.after(() => rmSync(workspace, { force: true, recursive: true }));
  mkdirSync(join(workspace, "assets"));
  const doc = initialDocument();
  Object.assign(doc.canvas, { width: 160, height: 90, frames });
  doc.slots = [];
  doc.scenes = [];
  doc.posters = [{ id: "pose", frame: 0 }];
  doc.outputs = [
    { id: "still", format: "png", width: 160, height: 90, safe: 0.05, poster: "pose" },
  ];
  const tool = (name) => ({
    path: realpathSync(process.env["PRISM_" + name]),
    sha256: process.env["PRISM_" + name + "_SHA256"],
  });
  const options = {
    workspace,
    document: doc,
    outputId: "still",
    coreSha256: process.env.PRISM_CORE_SHA256,
    browser: tool("TEST_BROWSER"),
    ffmpeg: tool("FFMPEG"),
    ffprobe: tool("FFPROBE"),
  };
  function asset(id, ext, bytes) {
    const path = "assets/" + id + "." + ext;
    writeFileSync(join(workspace, path), bytes);
    doc.assets.push({ id, path, sha256: hash(bytes), rights: "owned", redistribute: false });
    return id;
  }
  return { options, doc, asset, workspace };
}
function scene(id, start, end, fill) {
  return {
    id,
    start,
    end,
    layers: [{ id: id + "-background", kind: "rect", box, locked: false, fill, start, end }],
  };
}
async function sample(shot, x = 80, y = 45) {
  return [
    ...(await sharp(shot.png)
      .removeAlpha()
      .extract({ left: x, top: y, width: 1, height: 1 })
      .raw()
      .toBuffer()),
  ];
}

test("hard cuts at 5s and 10s use half-open global frames", async (t) => {
  const { options, doc } = setup(t);
  doc.scenes = [
    scene("a", 0, 150, "#ff0000"),
    scene("b", 150, 300, "#00ff00"),
    scene("c", 300, 450, "#0000ff"),
  ];
  assert.equal(timeline(doc).duration_seconds, 15);
  await withComposition(options, async ({ capture }) => {
    for (const [frame, expected] of [
      [149, [255, 0, 0]],
      [150, [0, 255, 0]],
      [299, [0, 255, 0]],
      [300, [0, 0, 255]],
      [449, [0, 0, 255]],
    ])
      assert.deepEqual(await sample(await capture(frame)), expected);
  });
});

test("one second overlap blends entire scenes without bleed from a hidden background", async (t) => {
  const { options, doc } = setup(t, 270);
  const second = scene("b", 120, 270, "#00ff00");
  second.transition = { kind: "crossfade", frames: 30 };
  second.layers.push({ ...second.layers[0], id: "cover", fill: "#0000ff" });
  doc.scenes = [scene("a", 0, 150, "#ff0000"), second];
  assert.equal(timeline(doc).duration_seconds, 9);
  await withComposition(options, async ({ capture }) => {
    assert.deepEqual(await sample(await capture(120)), [255, 0, 0]);
    const [r, g, b] = await sample(await capture(135));
    assert(Math.abs(r - 128) <= 1 && g === 0 && Math.abs(b - 128) <= 1, JSON.stringify([r, g, b]));
    assert.deepEqual(await sample(await capture(150)), [0, 0, 255]);
  });
  second.layers[0].keys = [{ property: "opacity", frame: 270, value: 0, ease: "linear" }];
  assert.throws(() => validateDocument(doc), { code: "invalid_keyframe" });
});

test("split a retimed MOV, preserve fractional source time, grade a copy and reject missing frames", async (t) => {
  const { doc, options, asset, workspace } = setup(t, 8);
  const colors = [
    "#010203",
    "#050607",
    "#ff0000",
    "#00ff00",
    "#0000ff",
    "#fedcba",
    "#408020",
    "#004480",
  ];
  for (const [i, background] of colors.entries()) {
    const data = await sharp({ create: { width: 160, height: 90, channels: 3, background } })
      .png()
      .toBuffer();
    writeFileSync(join(workspace, "frame-" + i + ".png"), data);
  }
  execFileSync(
    options.ffmpeg.path,
    [
      "-nostdin",
      "-v",
      "error",
      "-protocol_whitelist",
      "file",
      "-framerate",
      "30",
      "-i",
      "frame-%d.png",
      "-c:v",
      "png",
      "source.mov",
    ],
    { cwd: workspace },
  );
  const source = asset("footage", "mov", readFileSync(join(workspace, "source.mov")));
  const original = scene("look", 0, 8, "#111111");
  original.layers = [
    {
      kind: "video",
      asset: source,
      id: "clip",
      locked: false,
      box,
      start: 0,
      end: 8,
      trim: 2,
      speed: 0.5,
    },
  ];
  doc.scenes = [original];
  const first = await projectOperation(workspace, "project.init", { document: doc });
  const params = { base: first.revision, layer: "clip", frame: 3, right: "second" };
  const edit = await projectOperation(workspace, "project.split", params);
  assert.equal(edit.timeline.clips[1].source_start, 3.5);
  await assert.rejects(projectOperation(workspace, "project.split", params), {
    code: "stale_revision",
  });
  const { document } = await projectOperation(workspace, "project.inspect", {});
  assert.equal(sourceFrame(document.scenes[0].layers[1], 4), 4);
  assert.throws(() => split(doc, { ...params, frame: 8 }), { code: "invalid_interval" });
  assert.throws(() => split(doc, { ...params, right: "clip" }), { code: "duplicate_id" });
  assert.equal(atTime([0, 0.038, 0.082, 0.1], 0.081), 1);
  await withComposition({ ...options, document }, async ({ capture }) => {
    for (const frame of [3, 0, 1, 2, 4, 7, 0]) {
      const target = colors[2 + Math.floor(frame / 2)];
      assert.deepEqual(
        await sample(await capture(frame)),
        [...Buffer.from(target.slice(1), "hex")],
        "frame " + frame,
      );
    }
  });
  original.layers[0].grade = { saturation: 0 };
  await withComposition(options, async ({ capture }) => {
    const [r, g, b] = await sample(await capture(0));
    assert(Math.max(r, g, b) - Math.min(r, g, b) <= 1 && r > 40 && r < 70);
  });
  original.layers[0].speed = 2;
  await assert.rejects(
    withComposition(options, () => assert.fail()),
    { code: "short_video:clip" },
  );
  assert.equal(hash(readFileSync(join(workspace, "assets/footage.mov"))), doc.assets[0].sha256);
});

test("camera, eased vector and title share the frame clock across variants", async (t) => {
  const { options, doc, asset } = setup(t, 31);
  const font = asset(
    "font",
    "woff2",
    readFileSync(new URL("../registry/components/caret-swap/Geist-Latin.woff2", import.meta.url)),
  );
  const mark = asset(
    "vector",
    "svg",
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="#ffffff"/></svg>',
    ),
  );
  const key = (property, frame, value, ease = "linear") => ({ property, frame, value, ease });
  const main = scene("pan", 0, 31, "#111111");
  main.camera = [key("x", 0, 0), key("x", 30, 10), key("scale", 0, 1), key("scale", 30, 2)];
  const common = { start: 0, end: 31, locked: false };
  main.layers.push(
    {
      ...common,
      id: "mark",
      kind: "image",
      asset: mark,
      box: { x: 60, y: 40, width: 10, height: 10 },
      keys: [key("x", 0, 0, "out"), key("x", 30, 20)],
      variants: [{ output: "square", box: { x: 30, y: 30, width: 12, height: 12 } }],
    },
    {
      ...common,
      id: "heading",
      kind: "text",
      text: "A",
      font,
      fontSize: 10,
      fill: "#f1cede",
      box: { x: 50, y: 10, width: 60, height: 15 },
      keys: [key("opacity", 0, 0, "in"), key("opacity", 30, 1)],
    },
  );
  doc.scenes = [main];
  doc.outputs.push({ ...doc.outputs[0], id: "square", height: 160 });
  await withComposition(options, async ({ capture }) => {
    const middle = await capture(15);
    assert.equal(middle.bounds.find((b) => b.id === "heading").opacity, 0.25);
    const logo = middle.bounds.find((b) => b.id === "mark");
    assert.equal(logo.width, 15);
    assert.equal(logo.x, 77.5);
    assert.deepEqual(await sample(middle), [255, 255, 255]);
    assert.equal((await capture(30)).bounds.find((b) => b.id === "mark").x, 90);
  });
  await withComposition({ ...options, outputId: "square" }, async ({ capture }) => {
    const logo = (await capture(0)).bounds.find((b) => b.id === "mark");
    assert.deepEqual([logo.x, logo.y, logo.width], [30, 30, 12]);
  });
  main.camera.push(key("opacity", 3, 1));
  assert.throws(() => validateDocument(doc), { code: "invalid_keyframe" });
});
