import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initialDocument, validateDocument } from "../runtime/src/document.mjs";
import { withOfflinePage } from "./offline.mjs";
import { resolveFonts } from "./fonts.mjs";

test("resolve the checked-in Geist OFL fixture and fail on an undecodable face", async (t) => {
  const workspace = mkdtempSync(join(tmpdir(), "prism-font-"));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  mkdirSync(join(workspace, "assets"));
  const browser = {
    path: process.env.PRISM_TEST_BROWSER,
    sha256: process.env.PRISM_TEST_BROWSER_SHA256,
  };
  const project = initialDocument();
  Object.assign(project.scenes[0].layers[0], {
    kind: "text",
    text: "A new day",
    font: "brand",
    fontSize: 58,
  });
  const font = readFileSync(
    new URL("../registry/components/caret-swap/Geist-Latin.woff2", import.meta.url),
  );
  function load(bytes) {
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    project.assets = [
      { id: "brand", path: "assets/type.woff2", sha256, rights: "licensed", redistribute: false },
    ];
    writeFileSync(join(workspace, project.assets[0].path), bytes);
    validateDocument(project);
    return withOfflinePage({ workspace, browser, assets: project.assets }, async (ctx) =>
      Object.fromEntries(await resolveFonts(ctx, project)),
    );
  }
  assert.deepEqual((await load(font)).result, { brand: "Prism_brand" });
  assert.equal(
    project.assets[0].sha256,
    "19f9c92546aa300c312235e3125af1b81394d8db9a4bc4a425cd5b641d2d54e1",
  );
  await assert.rejects(load(Buffer.from("wOF2-damaged")), { code: "invalid_font" });
});
