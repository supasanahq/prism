import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, readFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { projectOperation } from "../runtime/src/project.mjs";
import { design } from "../runtime/src/templates.mjs";
import { bottle } from "../image/fixture.mjs";
import { hash } from "./scene.mjs";
import { render } from "./export.mjs";

test("one design, six individual compositions, focal crop and translated copy", async (t) => {
  const workspace = mkdtempSync(join(tmpdir(), "prism-template-"));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  mkdirSync(join(workspace, "assets"));
  const assets = [];
  function asset(id, ext, bytes) {
    const path = "assets/" + id + "." + ext;
    writeFileSync(join(workspace, path), bytes);
    assets.push({ id, path, sha256: hash(bytes), rights: "local-only", redistribute: false });
    return id;
  }
  const font = asset(
    "type",
    "woff2",
    readFileSync(new URL("../registry/components/caret-swap/Geist-Latin.woff2", import.meta.url)),
  );
  const product = asset("bottle", "png", await bottle());
  const logo = asset(
    "mark",
    "svg",
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="48"><path d="M0 44L24 0L48 44H36L24 22L12 44Z" fill="#28150e"/></svg>',
    ),
  );
  const alpha = Buffer.alloc(320 * 320 * 4);
  for (let i = 0; i < 320 * 320; i++) {
    const dx = Math.abs((i % 320) - 160),
      y = Math.floor(i / 320);
    alpha[i * 4 + 3] =
      (y >= 30 && y < 76 && dx < 31) ||
      (y >= 76 && y < 96 && dx < 21) ||
      (y >= 96 && y < 290 && dx < Math.min(70, 20 + 2 * (y - 96), 62 + 290 - y))
        ? 255
        : 0;
  }
  const mask = asset(
    "cut",
    "png",
    await sharp(alpha, { raw: { width: 320, height: 320, channels: 4 } })
      .png()
      .toBuffer(),
  );
  const plate = asset(
    "room",
    "svg",
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="100"><rect width="400" height="100" fill="#f1dace"/><rect x="300" width="100" height="100" fill="#f9f8f1"/></svg>',
    ),
  );
  assets.at(-1).focal = { x: 1, y: 0.5 };
  const template = {
    assets,
    product,
    mask,
    plate,
    font,
    logo,
    headlines: ["Ambre doux", "Le calme d’un jardin au premier matin du printemps"],
  };
  const first = await projectOperation(workspace, "project.init", { template });
  const { document } = await projectOperation(workspace, "project.inspect", {});
  assert.deepEqual(document, design(template));
  const opts = {
    workspace,
    document,
    browser: {
      path: process.env.PRISM_TEST_BROWSER,
      sha256: process.env.PRISM_TEST_BROWSER_SHA256,
    },
    coreSha256: process.env.PRISM_CORE_SHA256,
  };
  const results = new Map();
  for (const output of document.outputs) {
    const report = await render({ ...opts, outputId: output.id });
    assert.equal(report.observed.requests, 0);
    const bytes = readFileSync(join(workspace, report.path));
    const { width, height } = await sharp(bytes).metadata();
    assert.deepEqual([width, height], [output.width, output.height]);
    const bounds = report.preencode[0].bounds;
    const copy = bounds.filter((b) => b.id.startsWith("headline-"));
    assert.deepEqual(
      copy.map((b) => b.id),
      [output.id === "carousel-2" ? "headline-2" : "headline-1"],
    );
    const hero = bounds.find((b) => b.id === "subject");
    assert(hero.x >= copy[0].x + copy[0].width || hero.y >= copy[0].y + copy[0].height);
    if (output.id === "poster") {
      const corner = await sharp(bytes)
        .extract({ left: 2, top: 2, width: 1, height: 1 })
        .removeAlpha()
        .raw()
        .toBuffer();
      assert.deepEqual([...corner], [249, 248, 241]);
    }
    results.set(output.id, report.sha256);
    if (process.env.PRISM_TEST_DESIGN_DIR)
      writeFileSync(join(process.env.PRISM_TEST_DESIGN_DIR, output.id + ".png"), bytes, {
        flag: "wx",
      });
  }
  assert.equal(new Set(results.values()).size, 6);
  await assert.rejects(render({ ...opts, outputId: "poster" }), { code: "output_exists" });
  const move = structuredClone(document);
  move.scenes[0].layers.find((l) => l.id === "wordmark").box.x = 0;
  await assert.rejects(render({ ...opts, document: move, outputId: "poster" }), {
    code: "unsafe_area:wordmark",
  });
  const changed = await projectOperation(workspace, "project.edit", {
    base: first.revision,
    edits: [{ id: "headline-1", set: { text: "Toute la tendresse d’un soir d’été" } }],
  });
  assert.notEqual(changed.revision, first.revision);
  const revised = (await projectOperation(workspace, "project.inspect", {})).document;
  assert.notEqual(
    (await render({ ...opts, document: revised, outputId: "poster" })).sha256,
    results.get("poster"),
  );
  revised.scenes[0].layers.find((l) => l.id === "headline-1").text = "Longue traduction ".repeat(
    128,
  );
  await assert.rejects(render({ ...opts, document: revised, outputId: "poster" }), {
    code: "text_overflow:headline-1",
  });
  assert.throws(() => design({ ...template, headlines: [] }), { code: "invalid_template" });
  assert.throws(
    () =>
      design({
        ...template,
        logo: "subject",
        assets: assets.map((a) => (a.id === "mark" ? { ...a, id: "subject" } : a)),
      }),
    { code: "duplicate_id" },
  );
});
