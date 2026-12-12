import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  realpathSync,
  rmSync,
  readdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initialDocument, documentHash } from "../runtime/src/document.mjs";
import { restrictedEnvironment } from "../runtime/src/stage.mjs";
import { digest } from "./photo.mjs";

const source = process.env.PRISM_TEST_IMAGE;
test(
  "private installed layout, no renderer, signed-off sources and no overwrites",
  { skip: !source },
  async (t) => {
    const dir = mkdtempSync(join(realpathSync(tmpdir()), "prism-photo-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const home = join(dir, "home"),
      cwd = join(dir, "art"),
      root = realpathSync(source);
    mkdirSync(home);
    mkdirSync(join(cwd, "assets"), { recursive: true });
    const doc = initialDocument();
    const original = await sharp({
      create: { width: 40, height: 30, channels: 4, background: "#801020" },
    })
      .withMetadata({ orientation: 6 })
      .png()
      .toBuffer();
    const mask = await sharp({
      create: { width: 30, height: 40, channels: 4, background: "#ffffff80" },
    })
      .png()
      .toBuffer();
    for (const [id, bytes] of [
      ["product", original],
      ["alpha", mask],
    ]) {
      const path = "assets/" + id + ".png";
      doc.assets.push({
        id,
        path,
        sha256: digest(bytes),
        rights: "local-only",
        redistribute: false,
      });
      writeFileSync(join(cwd, path), bytes);
    }
    const run = (commands) => {
      writeFileSync(join(cwd, "prism.json"), JSON.stringify(doc));
      const args = [
        "--permission",
        "--allow-addons",
        ...[root, home, cwd].map((p) => "--allow-fs-read=" + p),
        "--allow-fs-write=" + cwd,
        "--allow-fs-write=" + home,
        join(root, "bin/prism.mjs"),
      ];
      const input = commands
        .map(([op, params], i) => JSON.stringify({ id: "test-" + i, protocol: 1, op, params }))
        .join("\n");
      const result = spawnSync(process.execPath, args, {
        env: restrictedEnvironment(home),
        input,
        cwd,
        timeout: 15000,
        encoding: "utf8",
      });
      assert.equal(result.status, 0, result.stderr.slice(-1400));
      return result.stdout
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
        .filter((e) => e.type !== "progress");
    };
    const ref = { base: documentHash(doc), asset: "product" };
    const edit = {
      ...ref,
      mask: "alpha",
      recipe: { export: { format: "webp", lossless: true }, adjust: { exposure: 1 } },
    };
    const [hello, info, stale, crop, first, repeat] = run([
      ["hello", { versions: [1] }],
      ["image.inspect", ref],
      ["image.edit", { ...edit, base: "stale" }],
      [
        "image.edit",
        { ...edit, recipe: { ...edit.recipe, crop: { left: 1, top: 2, width: 30, height: 4 } } },
      ],
      ["image.edit", edit],
      ["image.edit", edit],
    ]);
    assert.equal(hello.data.component, "image");
    assert.equal(hello.data.operations["image.edit"].uploads, false);
    assert.deepEqual([info.data.width, info.data.height], [30, 40]);
    assert.equal(stale.error.code, "stale_revision");
    assert.equal(crop.error.code, "crop_bounds");
    assert.equal(first.data.alpha.partial, 1200);
    assert.equal(first.data.mask_sha256, digest(mask));
    assert.equal(digest(readFileSync(join(cwd, first.data.path))), first.data.sha256);
    assert.equal(repeat.error.code, "output_exists");
    assert.equal(readdirSync(join(cwd, "renders")).length, 1);
    assert.deepEqual(readFileSync(join(cwd, "assets/product.png")), original);
    doc.scenes[0].layers.push({
      id: "bottle",
      kind: "image",
      asset: "product",
      mask: "alpha",
      locked: true,
      box: { x: 0, y: 0, width: 30, height: 40 },
      start: 0,
      end: 450,
    });
    assert.equal(
      run([["image.edit", { ...edit, base: documentHash(doc) }]])[0].error.code,
      "locked_layer",
    );
    writeFileSync(join(cwd, "assets/product.png"), mask);
    assert.equal(
      run([["image.inspect", { ...ref, base: documentHash(doc) }]])[0].error.code,
      "asset_changed",
    );
    assert.deepEqual(readdirSync(home), []);
  },
);
