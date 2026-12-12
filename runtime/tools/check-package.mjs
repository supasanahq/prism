import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  writeFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  mkdirSync,
  readdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { verifiedRuntime } from "../src/components.mjs";

// Run from a checkout. Build a real archive without publishing or enabling lifecycle hooks.
const root = fileURLToPath(new URL("../../", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "prism-audit-"));
const expected = [
  "LICENSE",
  "NOTICE",
  "README.md",
  "CHANGES.md",
  "THIRD-PARTY.md",
  "package.json",
  "bin/prism.mjs",
  "src/protocol.mjs",
  "src/components.mjs",
  "src/stage.mjs",
  "src/document.mjs",
  "src/templates.mjs",
  "src/timeline.mjs",
  "src/project.mjs",
  "contracts/projects.md",
  "contracts/prism.schema.json",
  "contracts/example.prism.json",
  "contracts/examples.json",
  "contracts/protocol.md",
];
try {
  const packed = JSON.parse(
    execFileSync(
      "npm",
      ["pack", "--ignore-scripts", "--offline", "--json", "--pack-destination", dir],
      { cwd: join(root, "runtime"), encoding: "utf8" },
    ),
  );
  assert.equal(packed.length, 1);
  const [{ filename, files }] = packed;
  assert.deepEqual(files.map((f) => f.path).sort(), expected.sort());
  const archive = join(dir, filename);
  const listed = execFileSync("tar", ["-tzf", archive], { encoding: "utf8" }).trim().split("\n");
  assert.deepEqual(listed.sort(), expected.map((path) => "package/" + path).sort());
  execFileSync("tar", ["-xzf", archive, "-C", dir]);
  const cwd = join(dir, "package");
  const read = (path) => readFileSync(join(cwd, path), "utf8");
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.name, "@halleyfy/prism");
  assert.equal(pkg.private, true);
  assert.equal(pkg.repository.url, "https://github.com/supasanahq/prism.git");
  assert.equal(pkg.license, "Apache-2.0");
  for (const prop of [
    "publishConfig",
    "scripts",
    "dependencies",
    "optionalDependencies",
    "bundledDependencies",
  ]) {
    assert.equal(Object.hasOwn(pkg, prop), false, prop);
  }
  assert.equal(read("LICENSE"), readFileSync(join(root, "LICENSE"), "utf8"));
  assert.match(read("NOTICE"), /a913c607838a90da648a1f3051438d48c3d5a9bd/);
  assert.match(read("CHANGES.md"), /Prism/);
  assert.match(read("THIRD-PARTY.md"), /FFmpeg/);
  for (const file of expected.filter((path) => path.endsWith(".mjs"))) {
    assert.doesNotMatch(
      read(file),
      /posthog|phc_|heygen\.com|telemetry|npm install|npx |@hyperframes\/cli/i,
    );
  }
  const home = join(dir, "home");
  mkdirSync(home);
  const cli = JSON.parse(
    execFileSync(process.execPath, ["bin/prism.mjs", "capabilities"], {
      cwd,
      env: { HOME: home, USERPROFILE: home },
      encoding: "utf8",
      timeout: 10000,
    }),
  );
  assert.equal(cli.data.runtime.version, pkg.version);
  assert.deepEqual(readdirSync(home), []);
  const component = {
    format: 1,
    component: "runtime",
    platform: "portable",
    protocol: 1,
    version: pkg.version,
    license: "LICENSE",
    files: expected.map((path) => {
      const bytes = readFileSync(join(cwd, path));
      return {
        path,
        bytes: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        executable: path === "bin/prism.mjs",
      };
    }),
  };
  const manifest = JSON.stringify(component, null, 2) + "\n";
  const pin = createHash("sha256").update(manifest).digest("hex");
  writeFileSync(join(cwd, "component.json"), manifest, { flag: "wx" });
  function operate(...args) {
    return JSON.parse(
      execFileSync(process.execPath, args, {
        cwd,
        env: { HOME: home, USERPROFILE: home },
        encoding: "utf8",
        timeout: 10000,
      }),
    ).data;
  }
  const project = join(dir, "project");
  mkdirSync(project);
  const local = (op) =>
    JSON.parse(
      execFileSync(process.execPath, [join(cwd, "bin/prism.mjs"), "project." + op], {
        cwd: project,
        env: { HOME: home, USERPROFILE: home },
        encoding: "utf8",
        timeout: 10000,
      }),
    ).data;
  const initial = local("init");
  assert.match(initial.revision, /^[0-9a-f]{64}$/);
  assert.equal(local("validate").revision, initial.revision);
  assert.equal(local("inspect").document.version, 1);
  const plan = operate("bin/prism.mjs", "plan", "runtime", cwd, pin);
  assert.equal(
    plan.bytes,
    component.files.reduce((sum, f) => sum + f.bytes, 0),
  );
  assert.deepEqual(readdirSync(home), []);
  assert.equal(operate("bin/prism.mjs", "setup", "runtime", cwd, pin).digest, pin);
  const installed = join(
    home,
    ".halleyfy",
    "prism",
    "components",
    "runtime",
    pin,
    "bin",
    "prism.mjs",
  );
  const before = process.env.HOME;
  const profile = process.env.USERPROFILE;
  try {
    process.env.HOME = process.env.USERPROFILE = home;
    await assert.rejects(verifiedRuntime(["0".repeat(64)]), { code: "untrusted_runtime" });
    assert.equal((await verifiedRuntime([pin])).entry, installed);
  } finally {
    if (before === undefined) delete process.env.HOME;
    else process.env.HOME = before;
    if (profile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = profile;
  }
  const inventory = operate(installed, "capabilities").components;
  assert.equal(inventory.find((item) => item.component === "runtime").digest, pin);
  assert.equal(operate("bin/prism.mjs", "remove", "runtime").installed, false);
  assert.equal(
    operate("bin/prism.mjs", "components").some((item) => item.installed),
    false,
  );
  const args = process.argv.slice(2);
  if (args.length) {
    assert.ok(args[0] === "--stage" && args.length === 2, "Expected --stage NEW_DIRECTORY");
    mkdirSync(args[1], { mode: 0o700 });
    cpSync(cwd, args[1], { recursive: true, errorOnExist: true, force: false });
  }
  console.log(
    JSON.stringify({
      component_sha256: pin,
      installed_bytes: plan.bytes,
      mode: "dry-run",
      destination: "https://github.com/supasanahq/prism/releases",
      published: false,
      filename,
      sha256: createHash("sha256").update(readFileSync(archive)).digest("hex"),
      files: listed.length,
    }),
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
