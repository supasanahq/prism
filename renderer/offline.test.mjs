import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { previewAsset, withOfflinePage } from "./offline.mjs";
import sharp from "sharp";

const browser = {
  path: process.env.PRISM_TEST_BROWSER,
  sha256: process.env.PRISM_TEST_BROWSER_SHA256,
};
const image =
  '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#2879ca"/></svg>';
function fixture(t) {
  const workspace = mkdtempSync(join(tmpdir(), "prism-check-"));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  writeFileSync(join(workspace, ".env"), "private");
  mkdirSync(join(workspace, "assets"));
  const path = "assets/shape.svg";
  writeFileSync(join(workspace, path), image);
  const asset = { id: "shape", path, sha256: createHash("sha256").update(image).digest("hex") };
  return { workspace, assets: [asset], browser };
}
test("a real browser renders authorized pixels in an offline page", async (t) => {
  const options = fixture(t);
  const { result, observed } = await previewAsset(options, "shape");
  assert.deepEqual(observed, { requests: 0, navigations: 0, extraTargets: 0, violations: 0 });
  const { data, info } = await sharp(result)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.equal(info.width, 256);
  assert.equal(info.height, 256);
  assert.deepEqual([...data.subarray(0, 4)], [40, 121, 202, 255]);
  assert.deepEqual(readdirSync(options.workspace).sort(), [".env", "assets"]);
});
test("unsafe paths, archives, SVG, links, oversized batches and wrong browser pins fail before launch", async (t) => {
  const options = fixture(t);
  const fail = async (assets, code) =>
    assert.rejects(
      withOfflinePage({ ...options, assets, browser: null }, () => assert.fail()),
      { code },
    );
  const [asset] = options.assets;
  for (const path of [
    "assets/a.zip",
    "assets/a.tar",
    "../.env",
    "https://example.invalid/a.png",
    "assets/a.html",
  ]) {
    await fail([{ ...asset, path }], "unsafe_path");
  }
  await fail(Array(257).fill(asset), "asset_limit");
  symlinkSync(join(options.workspace, ".env"), join(options.workspace, "assets/link.svg"));
  await fail([{ ...asset, path: "assets/link.svg" }], "unsafe_path");
  await assert.rejects(
    previewAsset({ ...options, browser: { ...browser, sha256: "0".repeat(64) } }, "shape"),
    { code: "browser_changed" },
  );
  writeFileSync(join(options.workspace, asset.path), "<svg><script/></svg>");
  await fail([asset], "unsafe_svg");
});
test("policy blocks external content before transmission", async (t) => {
  await assert.rejects(
    withOfflinePage(fixture(t), async ({ page }) => {
      await page.evaluate(async () => {
        const img = new Image();
        img.src = "https://example.invalid/blocked.png";
        await img.decode().then(
          () => {
            throw new Error("unprotected");
          },
          () => {},
        );
      });
    }),
    { code: "unsafe_render" },
  );
});
test("the browser cannot open a host file or load an undeclared asset", async (t) => {
  const options = fixture(t);
  await assert.rejects(
    withOfflinePage(options, async ({ page, asset }) => {
      await assert.rejects(asset("secret"), { code: "missing_asset" });
      const args = page.browser().process().spawnargs;
      assert.ok(args.includes("--remote-debugging-pipe"));
      assert.ok(!args.includes("--no-sandbox"));
      assert.ok(!args.some((arg) => arg.includes(options.workspace)));
      await page.evaluate(
        async (path) => {
          const probe = new Image();
          probe.src = path;
          await probe.decode().then(
            () => {
              throw new Error("host file accessible");
            },
            () => {},
          );
        },
        "file://" + join(options.workspace, ".env"),
      );
    }),
    { code: "unsafe_render" },
  );
});
test("a cancelled browser session releases the profile and source copies", async (t) => {
  const controller = new AbortController();
  const options = fixture(t);
  let live;
  await assert.rejects(
    withOfflinePage({ ...options, signal: controller.signal }, async ({ page }) => {
      live = page.browser();
      controller.abort();
    }),
    { name: "AbortError" },
  );
  assert.equal(live.connected, false);
  assert.deepEqual(readdirSync(options.workspace).sort(), [".env", "assets"]);
});
