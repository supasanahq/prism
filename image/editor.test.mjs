import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { documentHash, initialDocument } from "../runtime/src/document.mjs";
import { restrictedEnvironment } from "../runtime/src/stage.mjs";
import { digest, inspectPhoto } from "./photo.mjs";

// Exercise the packaged component when supplied and the source worker on every platform.
const installed = process.env.PRISM_TEST_IMAGE;
const entry = installed
  ? join(realpathSync(installed), "bin/prism.mjs")
  : fileURLToPath(new URL("./worker.mjs", import.meta.url));

test("an agent can refine, review, composite and grade verified assets without local inference", async (t) => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "prism-still-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home"),
    cwd = join(root, "project");
  mkdirSync(home);
  mkdirSync(join(cwd, "assets"), { recursive: true });
  const project = initialDocument();
  function add(id, bytes) {
    const path = "assets/" + id + ".png";
    project.assets.push({
      id,
      path,
      sha256: digest(bytes),
      rights: "local-only",
      redistribute: false,
    });
    writeFileSync(join(cwd, path), bytes);
  }
  const pixels = (color, w, h) =>
    sharp({ create: { width: w, height: h, channels: 4, background: color } });
  const original = await pixels("#345678", 8, 12).withMetadata({ orientation: 6 }).png().toBuffer();
  add("source", original);
  add("replacement", await pixels("#abcdef", 12, 8).png().toBuffer());
  add("offset", await pixels("#000000", 11, 8).png().toBuffer());

  function run(requests) {
    writeFileSync(join(cwd, "prism.json"), JSON.stringify(project));
    const base = documentHash(project);
    const input = requests
      .map((options, i) =>
        JSON.stringify({
          id: "edit-" + i,
          protocol: 1,
          op: "image.still",
          params: { base, asset: "source", ...options },
          ...(options.op ? { op: options.op, params: {} } : {}),
        }),
      )
      .join("\n");
    const permissions = installed
      ? [
          "--permission",
          "--allow-addons",
          "--allow-fs-read=" + realpathSync(installed),
          "--allow-fs-read=" + cwd,
          "--allow-fs-read=" + home,
          "--allow-fs-write=" + cwd,
          "--allow-fs-write=" + home,
        ]
      : [];
    const result = spawnSync(process.execPath, [...permissions, entry], {
      cwd,
      env: restrictedEnvironment(home),
      input,
      timeout: 15000,
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr.slice(-1400));
    const responses = result.stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line))
      .filter((e) => e.type !== "progress");
    assert.equal(responses.length, requests.length);
    return responses;
  }
  function file(response) {
    assert.equal(response.type, "result", JSON.stringify(response.error));
    const bytes = readFileSync(join(cwd, response.data.path));
    assert.equal(response.data.sha256, digest(bytes));
    return bytes;
  }
  const shape = { kind: "rect", x: 1, y: 2, width: 5, height: 4 };
  const select = { action: "select", shape };
  const [cap, retired, prepare, preparedAgain, selected, locked] = run([
    { op: "capabilities" },
    { op: "image.cutout" },
    { action: "prepare" },
    { action: "prepare" },
    select,
    { action: "select", shape: { ...shape, width: 1, height: 1 } },
  ]);
  assert.equal(cap.data.operations["image.still"].uploads, false);
  assert(!cap.data.operations["image.cutout"]);
  assert.equal(retired.error.code, "local_model_retired");
  assert.deepEqual(prepare.data, preparedAgain.data);
  const inspected = await inspectPhoto(file(prepare));
  assert.deepEqual([inspected.width, inspected.height, inspected.metadata], [12, 8, []]);
  add("patch", file(selected));
  add("label", file(locked));
  const mask = "patch",
    lock = "label",
    candidate = "replacement";
  const composite = { action: "composite", mask, lock, candidate };
  const stack = [
    { id: "lift", exposure: 1 },
    { id: "warm", temperature: 0.3, mask: "label", enabled: false },
  ];
  const [upload, cutout, preview, graded, output, damaged, redraw] = run([
    { action: "provider-mask", mask, lock },
    { action: "cutout", mask },
    {
      action: "preview",
      mask,
      view: "overlay",
      region: { x: 1, y: 2, width: 4, height: 4 },
      maxSide: 2,
    },
    { action: "adjust", lock, mask, stack },
    composite,
    { ...composite, action: "compare" },
    { action: "composite", redraw: true, candidate },
  ]);
  assert.equal(upload.data.selection.selected_pixels, 19);
  assert.equal(upload.data.selection.locked_pixels, 1);
  assert.equal(cutout.data.alpha.transparent, 76);
  assert.deepEqual([preview.data.width, preview.data.height], [2, 2]);
  assert.equal(graded.data.stack_masks.patch, selected.data.sha256);
  assert.equal(output.data.comparison.changed_pixels, 19);
  assert.equal(output.data.comparison.changed_protected_pixels, 0);
  assert.equal(damaged.data.comparison.changed_protected_pixels, 77);
  assert.equal(damaged.data.comparison.passed, false);
  assert.equal(redraw.data.comparison.changed_pixels, 96);
  const raw = await sharp(file(graded)).raw().toBuffer();
  assert.deepEqual([...raw.subarray(100, 103)], [52, 86, 120]); // locked (1,2)
  assert.notDeepEqual([...raw.subarray(104, 107)], [52, 86, 120]);
  assert.deepEqual([...raw.subarray(0, 3)], [52, 86, 120]);
  const [maskless, conflict, mismatch, unknown, path, badParams, stale] = run([
    { action: "composite", candidate },
    { ...composite, redraw: true },
    { ...composite, candidate: "offset" },
    { action: "adjust", stack: [{ id: "lift", exposure: 1, mask: "missing" }] },
    { action: "preview", view: "original", asset: "../source.png" },
    { action: "prepare", feather: 4 },
    { ...select, base: "stale" },
  ]);
  assert.equal(maskless.error.field, "redraw");
  assert.equal(conflict.error.field, "redraw");
  assert.equal(mismatch.error.code, "dimension_mismatch");
  assert.equal(unknown.error.code, "missing_reference");
  assert.equal(path.error.code, "missing_reference");
  assert.equal(badParams.error.field, "params.feather");
  assert.equal(stale.error.code, "stale_revision");
  writeFileSync(join(cwd, preview.data.path), Buffer.alloc(preview.data.bytes));
  assert.equal(
    run([
      {
        action: "preview",
        mask,
        view: "overlay",
        region: { x: 1, y: 2, width: 4, height: 4 },
        maxSide: 2,
      },
    ])[0].error.code,
    "output_exists",
  );
  project.scenes[0].layers.push({
    id: "approved",
    kind: "image",
    asset: "source",
    mask: "patch",
    locked: true,
    box: { x: 0, y: 0, width: 12, height: 8 },
    start: 0,
    end: 450,
  });
  const [blocked, blockedMask, review] = run([
    composite,
    { action: "adjust", asset: "patch", stack },
    { action: "preview", view: "original" },
  ]);
  assert.equal(blocked.error.code, "locked_layer");
  assert.equal(blockedMask.error.code, "locked_layer");
  file(review);
  assert.deepEqual(readFileSync(join(cwd, "assets/source.png")), original);
  writeFileSync(join(cwd, "assets/patch.png"), original);
  assert.equal(run([{ action: "select", mask }])[0].error.code, "asset_changed");
});
