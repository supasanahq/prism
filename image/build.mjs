import assert from "node:assert/strict";
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, dirname, resolve } from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const out = resolve(process.argv[2]);
const platform = process.env.PRISM_BUILD_TARGET ?? process.platform + "-" + process.arch;
assert(["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64", "win32-x64"].includes(platform));
const [os] = platform.split("-");
const windows = os === "win32";
assert(!existsSync(out), "Use a new private staging directory.");
const read = (path) =>
  readFileSync(
    join(
      process.env.PRISM_NATIVE_ROOT && path.startsWith("node_modules/@img/sharp-")
        ? process.env.PRISM_NATIVE_ROOT
        : root,
      path,
    ),
  );
const json = (x) => JSON.stringify(x, null, 2) + "\n";
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const pkg = JSON.parse(read("runtime/package.json"));
const dep = (id) => "node_modules/" + id + "/";
const addon = "@img/sharp-" + platform,
  vips = windows ? addon : "@img/sharp-libvips-" + platform;
const dependencies = ["sharp", "detect-libc", "@img/colour", addon, ...(windows ? [] : [vips])];
assert(
  process.argv.length === 3 || (process.argv.length === 4 && process.argv[3] === "image"),
  "Only the image component is available. Use a supplied mask or hosted Halleyfy isolation.",
);
const inventory = dependencies.map((name) => {
  const { version, license, repository } = JSON.parse(read(dep(name) + "package.json"));
  return { name, version, license, repository };
});
assert.equal(inventory[0].version, "0.35.5");
assert.equal(inventory[3].version, "0.35.5");
if (!windows) assert.equal(inventory[4].version, "1.3.4");
const binary = "lib/sharp-" + platform + "-0.35.5.node";
const versions = JSON.parse(read(dep(vips) + "versions.json"));
const libraries = windows
  ? ["libvips-42.dll", "libvips-cpp-" + versions.vips + ".dll"]
  : [
      os === "linux"
        ? "libvips-cpp.so." + versions.vips
        : "libvips-cpp." + versions.vips + ".dylib",
    ];
const native = "vendor/sharp/" + binary;
// Resolve only the candidate's binding. Disable Sharp's dynamic search through
// ancestor node_modules, libvips build tools and developer paths.
const result = await build({
  absWorkingDir: root,
  entryPoints: ["image/worker.mjs"],
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
  target: "node22",
  metafile: true,
  banner: {
    js: 'import {createRequire as prismRequire} from "node:module"; const require = prismRequire(import.meta.url);',
  },
  plugins: [
    {
      name: "fixed-binding",
      setup(builder) {
        // Utility reads only the version. Exclude package scripts and development-only tooling.
        builder.onLoad({ filter: /\/sharp\/package\.json$/ }, () => ({
          loader: "json",
          contents: JSON.stringify({ version: inventory[0].version }),
        }));
        builder.onLoad({ filter: /\/sharp\/dist\/sharp\.mjs$/ }, () => ({
          contents:
            'import { createRequire } from "node:module"; export default createRequire(import.meta.url)("../' +
            native +
            '");',
        }));
        builder.onLoad({ filter: /\/sharp\/dist\/libvips\.mjs$/ }, () => ({
          contents: 'export default {runtimePlatformArch:()=>"' + platform + '"};',
        }));
        builder.onLoad({ filter: /\/sharp\/dist\/utility\.mjs$/ }, ({ path }) => {
          const source = readFileSync(path, "utf8");
          const start = source.indexOf("let versions = {"),
            end = source.indexOf("versions.sharp = pkg.version;");
          assert(start > 0 && end > start);
          return {
            contents:
              source.slice(0, start) +
              "let versions=" +
              JSON.stringify(versions) +
              ";\n" +
              source.slice(end),
          };
        });
      },
    },
  ],
});
for (const path of Object.keys(result.metafile.inputs)) {
  if (path.includes("node_modules/"))
    assert(
      dependencies.some((id) => path.startsWith(dep(id))),
      path,
    );
}
const bundle = result.outputFiles[0];
assert(bundle.text.includes("../" + native));
assert.doesNotMatch(
  bundle.text,
  /\/Users\/|sharp-wasm32|sharp-libvips-dev|onnxruntime|u2net|posthog|phc_/i,
);
mkdirSync(out, { mode: 0o700 });
const files = [];
function add(path, data, executable = false) {
  const destination = join(out, path);
  mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
  writeFileSync(destination, data, { mode: executable ? 0o700 : 0o600, flag: "wx" });
  files.push({ path, bytes: Buffer.byteLength(data), sha256: sha(data), executable });
}
add("bin/prism.mjs", bundle.contents, true);
add(native, read(dep(addon) + binary));
for (const library of libraries)
  add(
    (windows ? "vendor/sharp/lib/" : "vendor/sharp-libvips-" + platform + "/lib/") + library,
    read(dep(vips) + "lib/" + library),
  );
for (const file of ["NOTICE", "LICENSE", "CHANGES.md"]) add(file, read("runtime/" + file));
for (const id of dependencies.slice(0, 4))
  add(
    "licenses/" + id.replace("@img/", "img-") + ".txt",
    read(dep(id) + (id === "@img/colour" ? "LICENSE.md" : "LICENSE")),
  );
add(
  "dependency-review.json",
  json({
    inventory,
    versions,
    modified: "Pinned Sharp native binding and version lookup. No dynamic module discovery.",
    distribution:
      "Local verification only. Review LGPL and transitive source obligations before distribution.",
  }),
);
const manifest = json({
  format: 1,
  component: "image",
  platform,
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
    bytes: files.reduce((sum, f) => sum + f.bytes, 0),
    review: [vips],
  }),
);
