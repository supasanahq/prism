import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  mkdirSync,
  symlinkSync,
  renameSync,
  readdirSync,
  rmSync,
  existsSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { initialDocument } from "../src/document.mjs";
import { projectOperation } from "../src/project.mjs";

const hash = (value) => createHash("sha256").update(value).digest("hex");
function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), "prism-project-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const root = join(home, "project");
  mkdirSync(root);
  mkdirSync(join(root, "assets"));
  const run = (op, params = {}) => projectOperation(root, "project." + op, params);
  const content =
    '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle r="8" fill="#ffff00"/></svg>';
  const asset = {
    id: "logo",
    path: "assets/logo.svg",
    sha256: hash(content),
    rights: "owned",
    redistribute: true,
  };
  writeFileSync(join(root, asset.path), content);
  return { home, root, run, asset, content };
}

test("edit, reject stale writes, recover original, preserve locked layers and validate history", async (t) => {
  const { root, run } = fixture(t);
  const { revision: base } = await run("init");
  await assert.rejects(run("init"), { code: "project_exists" });
  const edits = [{ id: "shape", set: { fill: "#113355" } }];
  const changed = await run("edit", { base, edits });
  assert.notEqual(changed.revision, base);
  assert.equal(changed.previous, base);
  await assert.rejects(run("edit", { base, edits }), { code: "stale_revision" });
  assert.equal((await run("inspect")).document.scenes[0].layers[0].fill, "#113355");
  await assert.rejects(
    run("edit", {
      base: changed.revision,
      edits: [{ id: "shape", set: JSON.parse('{"__proto__":{}}') }],
    }),
    { code: "invalid_edits" },
  );
  assert.equal((await run("restore", { base: changed.revision, revision: base })).revision, base);
  const history = join(root, "history", changed.revision + ".json");
  writeFileSync(history, JSON.stringify(initialDocument()));
  await assert.rejects(run("restore", { base, revision: changed.revision }), {
    code: "corrupt_history",
  });
  assert.equal((await run("validate")).revision, base);
  assert.ok(!existsSync(join(root, ".prism-write")));
});
test("a second writer fails safely and a locked layer rejects edits", async (t) => {
  const { root, run } = fixture(t);
  const document = initialDocument();
  document.scenes[0].layers[0].locked = true;
  document.slots = [];
  const { revision: base } = await run("init", { document });
  const edits = [{ id: "shape", set: { fill: "#ff0000" } }];
  await assert.rejects(run("edit", { base, edits }), { code: "locked_layer" });
  mkdirSync(join(root, ".prism-write"));
  await assert.rejects(run("edit", { base, edits }), { code: "project_busy" });
  assert.deepEqual((await run("inspect")).document, document);
});
test("import by digest, relocate an export, reject changed or missing assets and keep originals", async (t) => {
  const { home, root, run, asset, content } = fixture(t);
  const { revision: base } = await run("init");
  const imported = await run("import", { base, asset });
  const { document } = await run("inspect");
  const ref = document.assets[0];
  assert.equal(ref.path, "assets/" + asset.sha256 + ".svg");
  assert.equal(readFileSync(join(root, asset.path), "utf8"), content);
  writeFileSync(join(root, ".env"), "secret");
  const result = await run("export", { base: imported.revision });
  await assert.rejects(run("export", { base: imported.revision }), { code: "output_exists" });
  const dest = join(home, "another");
  renameSync(join(root, result.path), dest);
  assert.deepEqual(readdirSync(dest).sort(), ["assets", "assets.json", "prism.json"]);
  assert.deepEqual(readdirSync(join(dest, "assets")), [asset.sha256 + ".svg"]);
  assert.equal((await projectOperation(dest, "project.validate", {})).revision, imported.revision);
  writeFileSync(join(dest, ref.path), content.replace("ffff00", "000000"));
  await assert.rejects(projectOperation(dest, "project.validate", {}), {
    code: "asset_changed",
    field: "assets[0]",
  });
  rmSync(join(dest, ref.path));
  await assert.rejects(projectOperation(dest, "project.validate", {}), { code: "missing_asset" });
  assert.equal((await run("validate")).revision, imported.revision);
});
test("local-only rights prevent export and font resolution requires a matching digest", async (t) => {
  const { run, root, asset } = fixture(t);
  const bytes = Buffer.from("wOF2-probe");
  const font = {
    ...asset,
    id: "type",
    path: "assets/font.woff2",
    sha256: hash(bytes),
    rights: "local-only",
    redistribute: false,
  };
  const doc = initialDocument();
  doc.assets = [font];
  Object.assign(doc.scenes[0].layers[0], {
    kind: "text",
    text: "Title",
    font: "type",
    fontSize: 60,
  });
  await assert.rejects(run("init", { document: doc }), { code: "missing_asset" });
  writeFileSync(join(root, font.path), bytes);
  const { revision: base, fonts } = await run("init", { document: doc });
  assert.deepEqual(fonts, [{ id: "type", sha256: font.sha256 }]);
  await assert.rejects(run("export", { base }), { code: "redistribution_denied" });
  assert.ok(!existsSync(join(root, "packages")));
});
test("refuse linked sources, linked history and unsafe metadata", async (t) => {
  const { home, root, run } = fixture(t);
  if (process.platform === "win32") return;
  symlinkSync(home, join(root, "history"));
  await assert.rejects(run("init"), { code: "unsafe_path" });
  assert.ok(!existsSync(join(root, "prism.json")));
  symlinkSync(join(root, "assets/logo.svg"), join(root, "prism.json"));
  await assert.rejects(run("inspect"), { code: "unsafe_path" });
});
test("CLI creates, inspects, edits, validates and restores a project by revision", (t) => {
  const { root } = fixture(t);
  const cli = fileURLToPath(new URL("../bin/prism.mjs", import.meta.url));
  function run(op, params = {}) {
    const reply = spawnSync(process.execPath, [cli, "project." + op, JSON.stringify(params)], {
      cwd: root,
      env: { HOME: root },
      encoding: "utf8",
    });
    assert.equal(reply.status, 0, reply.stdout);
    return JSON.parse(reply.stdout).data;
  }
  const first = run("init", { id: "launch" });
  assert.equal(first.revision, run("inspect").revision);
  const edit = run("edit", {
    base: first.revision,
    edits: [{ id: "shape", set: { fill: "#eeff00" } }],
  });
  assert.equal(run("validate").revision, edit.revision);
  assert.equal(
    run("restore", { base: edit.revision, revision: first.revision }).revision,
    first.revision,
  );
});
test("CLI streams project commands and actionable validation errors", (t) => {
  const { root } = fixture(t);
  const cli = fileURLToPath(new URL("../bin/prism.mjs", import.meta.url));
  const input = [
    ["init", {}],
    ["inspect", {}],
    ["validate", {}],
    ["edit", { base: "bad", edits: [] }],
  ]
    .map(([op, params], i) =>
      JSON.stringify({ id: "case" + i, op: "project." + op, protocol: 1, params }),
    )
    .join("\n");
  const p = spawnSync(process.execPath, [cli], {
    input,
    encoding: "utf8",
    cwd: root,
    env: { HOME: root },
  });
  assert.equal(p.status, 0, p.stderr);
  const [first, inspected, checked, last] = p.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(first.data.revision, checked.data.revision);
  assert.equal(inspected.data.document.version, 1);
  assert.equal(last.error.code, "invalid_revision");
  assert.equal(last.error.field, "base");
});

test("selection provenance follows the source, acceptance and undo are revisioned", async (t) => {
  const { root, run } = fixture(t);
  const bytes = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z5dYAAAAASUVORK5CYII=",
    "base64",
  );
  const source = {
    id: "photo",
    path: "assets/source.png",
    rights: "owned",
    redistribute: true,
    sha256: hash(bytes),
  };
  writeFileSync(join(root, source.path), bytes);
  const init = await run("init");
  const { revision: base } = await run("import", { base: init.revision, asset: source });
  const mask = {
    ...source,
    id: "patch",
    width: 1,
    height: 1,
    still: {
      version: 1,
      source: "photo",
      source_sha256: source.sha256,
      action: "select",
      accepted: false,
      dependencies: [],
      recipe: JSON.stringify({
        asset: "photo",
        action: "select",
        shape: { kind: "rect", x: 0, y: 0, width: 1, height: 1 },
      }),
    },
  };
  await assert.rejects(
    run("import", {
      base,
      asset: { ...mask, still: { ...mask.still, source_sha256: hash("other") } },
    }),
    { code: "invalid_still" },
  );
  const edit = await run("import", { base, asset: mask });
  await assert.rejects(run("still", { base, asset: "patch" }), { code: "stale_revision" });
  const reviewed = await run("still", { base: edit.revision, asset: "patch" });
  assert.equal((await run("inspect")).document.assets[1].still.accepted, true);
  await run("restore", { base: reviewed.revision, revision: edit.revision });
  assert.equal((await run("inspect")).document.assets[1].still.accepted, false);
});
