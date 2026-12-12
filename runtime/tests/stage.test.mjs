import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  readFileSync,
  existsSync,
  symlinkSync,
  linkSync,
  readdirSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { withStagedAssets } from "../src/stage.mjs";

const logo =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><g><path fill="#fff" d="M 1 1 L 20 1 Z"/></g></svg>';
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "prism-sources-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "assets"));
  function source(content = logo, path = "assets/original.svg") {
    writeFileSync(join(root, path), content);
    return { id: "brand", path, sha256: createHash("sha256").update(content).digest("hex") };
  }
  return { root, source };
}
test("stage copies only authorized bytes and never forwards host credentials", async (t) => {
  const { root, source } = fixture(t);
  const file = source();
  writeFileSync(join(root, ".env"), "unrelated");
  let staged;
  await withStagedAssets(root, [file], async ({ stage, files, env }) => {
    staged = stage;
    assert.deepEqual(readdirSync(stage), ["brand.svg"]);
    assert.equal(files[0].sha256, file.sha256);
    assert.equal(readFileSync(join(stage, files[0].filename), "utf8"), logo);
    assert.deepEqual(Object.keys(env).sort(), [
      "DO_NOT_TRACK",
      "HOME",
      "LANG",
      "TEMP",
      "TMP",
      "TMPDIR",
      "TZ",
      "USERPROFILE",
    ]);
    assert.equal(env.HOME, stage);
  });
  assert.equal(existsSync(staged), false);
  assert.equal(readFileSync(join(root, file.path), "utf8"), logo);
});
test("reject links, undeclared locations, external references, archives and executable input before dispatch", async (t) => {
  const { root, source } = fixture(t);
  const file = source();
  const run = (assets) => withStagedAssets(root, assets, () => assert.fail("unexpected dispatch"));
  for (const path of [
    "../private.svg",
    "assets/../../logo.svg",
    "assets/project.zip",
    "https://example.invalid/logo.svg",
    "assets/scene.html",
    "assets/con.png",
  ]) {
    await assert.rejects(run([{ ...file, path }]), { code: "unsafe_path" });
  }
  await assert.rejects(run([file, file]), { code: "invalid_asset" });
  await assert.rejects(run([{ ...file, sha256: "0".repeat(64) }]), { code: "asset_changed" });
  if (process.platform !== "win32") {
    symlinkSync(join(root, file.path), join(root, "assets/link.svg"));
    await assert.rejects(run([{ ...file, path: "assets/link.svg" }]), { code: "unsafe_path" });
  }
  linkSync(join(root, file.path), join(root, "assets/hard.svg"));
  await assert.rejects(run([file]), { code: "unsafe_path" });
});
test("static SVG rejects non-geometric content even with a matching digest", async (t) => {
  const { root, source } = fixture(t);
  for (const body of [
    "<script/>",
    '<image href="https://example.invalid"/>',
    '<path style="fill:red"/>',
    '<g onload="bad"/>',
    '<circle fill="url(x)"/>',
    "<!DOCTYPE x>",
    "<path>",
  ]) {
    const file = source("<svg>" + body + "</svg>");
    await assert.rejects(
      withStagedAssets(root, [file], () => assert.fail("unexpected render")),
      { code: "unsafe_svg" },
    );
  }
  const fake = source(logo, "assets/photo.png");
  await assert.rejects(
    withStagedAssets(root, [fake], () => assert.fail("unexpected render")),
    { code: "invalid_format" },
  );
});
test("cancellation and render errors clean staged copies and preserve originals", async (t) => {
  const { root, source } = fixture(t);
  const file = source();
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    withStagedAssets(root, [file], () => assert.fail("not cancelled"), {
      signal: controller.signal,
    }),
    { name: "AbortError" },
  );
  let folder;
  await assert.rejects(
    withStagedAssets(root, [file], ({ stage }) => {
      folder = stage;
      throw new Error("cancel");
    }),
    /cancel/,
  );
  assert.equal(existsSync(folder), false);
  assert.equal(readFileSync(join(root, file.path), "utf8"), logo);
});
