import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, mkdirSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { initialDocument } from "../runtime/src/document.mjs";
import { compile, lint, withComposition } from "./scene.mjs";

function fixture(t) {
  const workspace = mkdtempSync(join(tmpdir(), "prism-scenes-"));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  const document = initialDocument();
  const browser = {
    path: process.env.PRISM_TEST_BROWSER,
    sha256: process.env.PRISM_TEST_BROWSER_SHA256,
  };
  return {
    workspace,
    document,
    browser,
    coreSha256: process.env.PRISM_CORE_SHA256,
    outputId: "frame",
  };
}
test("static validation rejects broken markup and foreign references before capture", async (t) => {
  const options = fixture(t);
  const { body } = compile(options.document, "poster");
  assert.deepEqual(await lint(body), []);
  assert.ok((await lint(body.replace('data-width="1080"', ""))).length > 0);
  assert.throws(() => compile(options.document, "unknown"), { code: "unknown_output" });
  await assert.rejects(
    withComposition({ ...options, coreSha256: "0".repeat(64) }, () => assert.fail()),
    { code: "runtime_changed" },
  );
});
test("seek the built fork, return to a named state and match the expected pixels and layout", async (t) => {
  const opts = fixture(t);
  const { result, observed } = await withComposition(opts, async ({ capture }) => {
    const full = await capture(360);
    const zero = await capture(0);
    const halfway = await capture(23);
    const repeat = await capture(360);
    assert.equal(full.sha256, repeat.sha256);
    assert.notEqual(full.sha256, zero.sha256);
    assert.notEqual(halfway.sha256, full.sha256);
    assert.notEqual(halfway.sha256, zero.sha256);
    assert.deepEqual(full.bounds, [
      { id: "shape", x: 240, y: 660, width: 600, height: 600, opacity: 1 },
    ]);
    await assert.rejects(capture(450), { code: "invalid_frame" });
    return full;
  });
  assert.equal(observed.requests, 0);
  const { data, info } = await sharp(result.png)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.equal(info.width, 1080);
  assert.equal(info.height, 1920);
  const at = (960 * 1080 + 540) * 3;
  assert.deepEqual([...data.subarray(at, at + 3)], [241, 174, 114]);
});
test("text is inert, the declared font loads and an overflowing layer fails preflight", async (t) => {
  const opts = fixture(t);
  mkdirSync(join(opts.workspace, "assets"));
  copyFileSync(
    new URL("../registry/components/caret-swap/Geist-Latin.woff2", import.meta.url),
    join(opts.workspace, "assets/type.woff2"),
  );
  opts.document.assets = [
    {
      id: "brand",
      path: "assets/type.woff2",
      rights: "licensed",
      redistribute: false,
      sha256: "19f9c92546aa300c312235e3125af1b81394d8db9a4bc4a425cd5b641d2d54e1",
    },
  ];
  const layer = opts.document.scenes[0].layers[0];
  Object.assign(layer, {
    kind: "text",
    text: '<img src="https://example.invalid/x">',
    font: "brand",
    fontSize: 24,
    maxLines: 2,
  });
  assert.ok(!compile(opts.document, "frame").body.includes("example.invalid"));
  const { observed } = await withComposition(opts, async ({ capture }) => capture(360));
  assert.equal(observed.requests, 0);
  layer.fontSize = 100;
  layer.text = "Long words ".repeat(100);
  await assert.rejects(
    withComposition(opts, () => assert.fail()),
    { code: "text_overflow:shape" },
  );
});
