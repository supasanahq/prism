import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isBuiltin } from "node:module";
import { build } from "esbuild";

// Staging only. No secret access, installer, executable download or publish path.
const root = fileURLToPath(new URL("../", import.meta.url));
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const out = resolve(process.argv[2]);
assert(!existsSync(out), "Supply a new staging directory");
const core = readFileSync(join(root, "packages/core/dist/hyperframe.runtime.iife.js"));
const pins = {
  core: sha(core),
  browser: process.env.PRISM_TEST_BROWSER_SHA256,
  ffmpeg: process.env.PRISM_FFMPEG_SHA256,
  ffprobe: process.env.PRISM_FFPROBE_SHA256,
};
for (const value of Object.values(pins)) assert.match(value, /^[0-9a-f]{64}$/);
assert.equal(pins.core, process.env.PRISM_CORE_SHA256);
const pkg = JSON.parse(readFileSync(join(root, "runtime/package.json")));
const bundled = await build({
  absWorkingDir: root,
  entryPoints: ["renderer/worker.mjs"],
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node22",
  metafile: true,
  // ws documents both switches. Linkedom's own fallback keeps lint free of
  // optional native canvas bindings. Rasterization belongs to Chrome.
  define: { "process.env.WS_NO_BUFFER_UTIL": "true", "process.env.WS_NO_UTF_8_VALIDATE": "true" },
  alias: { canvas: join(root, "node_modules/linkedom/commonjs/canvas-shim.cjs") },
  plugins: [
    {
      name: "offline-browser",
      setup(builder) {
        // Preserve the upstream renderer/version tag without scanning host ancestors.
        builder.onLoad({ filter: /\/engine\/src\/utils\/renderProvenance\.ts$/ }, ({ path }) => {
          const source = readFileSync(path, "utf8");
          const original = "export const PROVENANCE_VERSION = readEngineVersion();";
          assert(source.includes(original));
          const version = JSON.parse(
            readFileSync(join(root, "packages/engine/package.json"), "utf8"),
          ).version;
          return {
            loader: "ts",
            contents:
              "/*! Prism modification: pinned build time engine version. */\n" +
              source.replace(
                original,
                "export const PROVENANCE_VERSION = " + JSON.stringify(version) + ";",
              ),
          };
        });
        builder.onResolve({ filter: /\/httpUtil\.js$/ }, (args) => {
          if (args.importer.replaceAll("\\", "/").includes("/@puppeteer/browsers/lib/"))
            return { path: join(root, "renderer/no-downloads.mjs") };
        });
      },
    },
  ],
  legalComments: "eof",
  write: false,
  banner: {
    js: 'import { createRequire as __prismRequire } from "node:module"; import { fileURLToPath as __prismURL } from "node:url"; import { dirname as __prismDir } from "node:path"; var require=__prismRequire(import.meta.url), __filename=__prismURL(import.meta.url), __dirname=__prismDir(__filename);',
  },
});
assert.equal(bundled.outputFiles.length, 1);
for (const output of Object.values(bundled.metafile.outputs)) {
  assert.deepEqual(
    output.imports.filter((dep) => !isBuiltin(dep.path)).map((dep) => dep.path),
    [],
    "Unexpected external dependencies",
  );
}
const dependencies = new Map();
for (const input of Object.keys(bundled.metafile.inputs)) {
  const match = input.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//);
  if (!match) continue;
  const dir = resolve(root, match[1]);
  const meta = JSON.parse(readFileSync(join(dir, "package.json")));
  const id = meta.name + "@" + meta.version;
  if (!dependencies.has(id)) {
    const file = [
      "LICENSE",
      "LICENSE.md",
      "LICENSE.txt",
      "LICENSE-MIT",
      "LICENSE-MIT.txt",
      "LICENCE",
    ].find((name) => existsSync(join(dir, name)));
    let text = file ? readFileSync(join(dir, file), "utf8") : null;
    if (id === "boolbase@1.0.0")
      text = readFileSync(join(root, "renderer/licenses/boolbase-1.0.0.txt"), "utf8");
    // Upstream ships the copyright and SPDX notice in each file instead.
    if (["puppeteer-core@25.13.0", "@puppeteer/browsers@3.2.4"].includes(id)) {
      const entry =
        meta.name === "puppeteer-core" ? "lib/puppeteer/puppeteer-core.js" : "lib/main.js";
      const header = readFileSync(join(dir, entry), "utf8").split("*/")[0];
      assert(header.includes("Google Inc.") && header.includes("Apache-2.0"));
      text = header + "*/\n" + readFileSync(join(root, "LICENSE"), "utf8");
    }
    dependencies.set(id, { license: meta.license ?? "REVIEW", text });
  }
}
assert(bundled.outputFiles[0].text.includes("offline_browser_required"));
assert.doesNotMatch(
  bundled.outputFiles[0].text,
  /proxy-agent|process\.env\.WS_NO_BUFFER_UTIL|posthog|phc_/i,
);
assert(!bundled.outputFiles[0].text.includes("/Users/"), "Absolute home path in bundle");
const json = (value) => JSON.stringify(value, null, 2) + "\n";
const files = [];
mkdirSync(out, { mode: 0o700 });
function add(path, data, executable = false) {
  const target = join(out, path);
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
  writeFileSync(target, data, { flag: "wx", mode: executable ? 0o700 : 0o600 });
  files.push({ path, bytes: Buffer.byteLength(data), sha256: sha(data), executable });
}
add("bin/prism.mjs", bundled.outputFiles[0].contents, true);
add("bin/core.js", core);
add("bin/pins.json", json(pins));
for (const [entry, platform, target, name] of [
  ["reviewer/entry.mjs", "node", "node22", "reviewer.mjs"],
  ["reviewer/app.mjs", "browser", "es2022", "review.js"],
]) {
  const result = await build({
    absWorkingDir: root,
    entryPoints: [entry],
    bundle: true,
    format: "esm",
    platform,
    target,
    metafile: true,
    write: false,
    legalComments: "eof",
  });
  assert(Object.keys(result.metafile.inputs).every((i) => !i.includes("node_modules/")));
  assert(!result.outputFiles[0].text.includes("/Users/"));
  add("bin/" + name, result.outputFiles[0].contents);
}
for (const name of ["review.html", "review.css"])
  add("bin/" + name, readFileSync(join(root, "reviewer", name)));
for (const file of ["NOTICE", "LICENSE", "CHANGES.md"])
  add(file, readFileSync(join(root, "runtime", file)));
add(
  "dependency-review.json",
  json(Object.fromEntries([...dependencies].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))),
);
const manifest = json({
  format: 1,
  component: "renderer",
  platform: process.env.PRISM_BUILD_TARGET ?? process.platform + "-" + process.arch,
  protocol: 1,
  version: pkg.version,
  license: "LICENSE",
  files,
});
writeFileSync(join(out, "component.json"), manifest, { flag: "wx" });
console.log(
  json({
    digest: sha(manifest),
    published: false,
    bytes: files.reduce((total, row) => total + row.bytes, 0),
    dependencies: dependencies.size,
    review: [...dependencies]
      .filter(([, info]) => !info.text || info.license === "REVIEW")
      .map(([id]) => id),
  }),
);
