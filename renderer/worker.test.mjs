import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initialDocument, documentHash } from "../runtime/src/document.mjs";
import { restrictedEnvironment } from "../runtime/src/stage.mjs";

const source = process.env.PRISM_TEST_RENDERER;
test(
  "isolated renderer candidate handles negotiation, pin errors, stale inputs and actual media",
  { skip: !source },
  (t) => {
    const dir = mkdtempSync(join(realpathSync(tmpdir()), "prism-pair-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const root = realpathSync(source);
    const manifest = JSON.parse(readFileSync(join(root, "component.json")));
    assert.equal(manifest.component, "renderer");
    const workspace = join(dir, "art"),
      home = join(dir, "home");
    mkdirSync(home);
    mkdirSync(workspace);
    const doc = initialDocument();
    doc.outputs.forEach((o) => Object.assign(o, { width: 180, height: 320 }));
    doc.canvas.frames = doc.scenes[0].end = doc.scenes[0].layers[0].end = 6;
    doc.scenes[0].layers[0].keys[1].frame = 3;
    doc.posters[0].frame = 4;
    const base = documentHash(doc);
    writeFileSync(join(workspace, "prism.json"), JSON.stringify(doc));
    const tools = [
      process.env.PRISM_TEST_BROWSER,
      process.env.PRISM_FFMPEG,
      process.env.PRISM_FFPROBE,
    ].map((path) => realpathSync(path));
    const run = (commands, paths = tools) => {
      const args = [
        "--permission",
        "--allow-child-process",
        ...[home, root, workspace, ...paths].map((path) => "--allow-fs-read=" + path),
        "--allow-fs-write=" + home,
        "--allow-fs-write=" + workspace,
        join(root, "bin/prism.mjs"),
        ...paths,
      ];
      const input = commands
        .map(([op, params], i) => JSON.stringify({ id: "worker-" + i, protocol: 1, op, params }))
        .join("\n");
      const reply = spawnSync(process.execPath, args, {
        env: {
          ...restrictedEnvironment(home),
          ...(process.env.PRISM_TRACE_PERMISSIONS === "1"
            ? { NODE_DEBUG_NATIVE: "PERMISSION_MODEL" }
            : {}),
        },
        cwd: workspace,
        input,
        encoding: "utf8",
        timeout: 30000,
      });
      if (process.env.PRISM_TRACE_PERMISSIONS === "1")
        t.diagnostic(
          reply.stderr
            .split("\n")
            .filter((line) => line.includes("Access false"))
            .join("\n"),
        );
      assert.equal(reply.status, 0, reply.stderr.slice(-1100));
      return reply.stdout
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
        .filter((e) => e.type !== "progress");
    };
    const [hello, stale, unsupported, bad] = run([
      ["hello", { versions: [1] }],
      ["snapshot", { base: "stale", output: "frame" }],
      ["render", { base, output: "poster" }],
      ["snapshot", { base, output: "frame", browser: "fake" }],
    ]);
    assert.equal(hello.data.component, "renderer");
    assert.equal(stale.error.code, "stale_revision");
    assert.equal(unsupported.error.code, "unsupported_output");
    assert.equal(bad.error.code, "invalid_params");
    assert.equal(
      run([["snapshot", { base, output: "frame" }]], [tools[1]])[0].error.code,
      "browser_changed",
    );
    const [still, video] = run([
      ["snapshot", { base, output: "frame" }],
      ["render", { base, output: "reel" }],
    ]);
    assert.equal(still.type, "result", JSON.stringify(still.error));
    assert.equal(video.type, "result", JSON.stringify(video.error));
    assert.equal(still.data.sha256, video.data.preencode[0].sha256);
    assert.equal(video.data.stream.nb_read_frames, "6");
    const [review, wrong] = run([
      ["review.check", { base, output: "frame", frames: [4] }],
      ["review.frames", { base, asset: "missing", frames: [0], sheet: true }],
    ]);
    assert.equal(review.data.design.frames[0].sha256, still.data.sha256);
    assert.equal(wrong.error.code, "invalid_review");
  },
);
