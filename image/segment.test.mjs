import { test } from "node:test";
import assert from "node:assert/strict";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  realpathSync,
  rmSync,
  mkdtempSync,
  readdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import sharp from "sharp";
import { initialDocument, documentHash } from "../runtime/src/document.mjs";
import { restrictedEnvironment } from "../runtime/src/stage.mjs";
import { digest } from "./photo.mjs";
import models from "./models.json" with { type: "json" };

import { bottle } from "./fixture.mjs";

const roots = {
  portrait: process.env.PRISM_TEST_PORTRAIT,
  product: process.env.PRISM_TEST_PRODUCT,
  image: process.env.PRISM_TEST_IMAGE,
};
test(
  "optional real ONNX masks are subject-specific and always require review",
  { skip: !Object.values(roots).every(Boolean) || !process.env.PRISM_TEST_PHOTO },
  async (t) => {
    const dir = mkdtempSync(join(realpathSync(tmpdir()), "prism-seg-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const home = join(dir, "home"),
      cwd = join(dir, "art");
    mkdirSync(home);
    mkdirSync(join(cwd, "assets"), { recursive: true });
    const doc = initialDocument();
    for (const [id, bytes] of [
      ["bottle", await bottle()],
      ["portrait", readFileSync(process.env.PRISM_TEST_PHOTO)],
    ]) {
      if (id === "portrait")
        assert.equal(
          digest(bytes),
          "88431cd9653ccd539741b555fb0a46b61558b301d4110412b5bc28b5e3ea6cb5",
        );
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
    writeFileSync(join(cwd, "prism.json"), JSON.stringify(doc));
    function run(worker, subject, asset) {
      const root = realpathSync(roots[worker]);
      const args = [
        "--permission",
        "--allow-addons",
        ...[root, home, cwd].map((p) => "--allow-fs-read=" + p),
        "--allow-fs-write=" + cwd,
        "--allow-fs-write=" + home,
        join(root, "bin/prism.mjs"),
      ];
      const input = JSON.stringify({
        id: "check",
        protocol: 1,
        op: "image.cutout",
        params: { base: documentHash(doc), subject, asset },
      });
      const result = spawnSync(process.execPath, args, {
        env: restrictedEnvironment(home),
        input,
        cwd,
        timeout: 30000,
        encoding: "utf8",
      });
      assert.equal(result.status, 0, result.stderr.slice(-1400));
      return JSON.parse(result.stdout.trim().split("\n").at(-1));
    }
    assert.equal(run("image", "product", "bottle").error.code, "weights_missing");
    assert.equal(run("image", "pet", "portrait").error.code, "unsupported_subject");
    const wrong = run("portrait", "product", "bottle");
    assert.equal(wrong.error.code, "unsupported_subject");
    assert.match(wrong.error.remedy, /mask.*quote/);
    assert.deepEqual(readdirSync(cwd).sort(), ["assets", "prism.json"]);
    for (const [subject, id] of [
      ["product", "bottle"],
      ["portrait", "portrait"],
    ]) {
      const result = run(subject, subject, id);
      assert.equal(result.type, "result", JSON.stringify(result.error));
      const { path, model_sha256, review_required, width, height } = result.data;
      assert.equal(model_sha256, models[subject].sha256);
      assert.equal(review_required, true);
      const source = readFileSync(join(cwd, path));
      const alpha = await sharp(source).extractChannel("alpha").raw().toBuffer();
      const sample = (x, y) => alpha[Math.floor(height * y) * width + Math.floor(width * x)];
      if (subject === "portrait") assert(sample(0.44, 0.22) > 220);
      assert(sample(0.5, 0.5) > 220);
      assert(sample(0.03, 0.03) < 32);
      assert(sample(0.9, 0.12) < 32);
      t.diagnostic(
        [
          subject,
          width,
          height,
          digest(source),
          sample(0.5, 0.5),
          sample(0.03, 0.03),
          sample(0.9, 0.12),
        ].join(" "),
      );
    }
    assert.deepEqual(readdirSync(home), []);
  },
);
