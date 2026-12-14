import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import {
  mkdtempSync,
  renameSync,
  writeFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  readdirSync,
  symlinkSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { setup, verifiedRuntime } from "../src/components.mjs";

const hash = (data) => createHash("sha256").update(data).digest("hex");
function project(t) {
  const dir = mkdtempSync(join(tmpdir(), "prism-fixture-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = join(dir, "home");
  mkdirSync(home);
  function run(...args) {
    const result = spawnSync(
      process.execPath,
      [fileURLToPath(new URL("../bin/prism.mjs", import.meta.url)), ...args],
      { env: { HOME: home, USERPROFILE: home }, cwd: home, encoding: "utf8" },
    );
    assert.equal(result.stderr, "");
    const event = JSON.parse(result.stdout);
    assert.equal(result.status, event.type === "error" ? 2 : 0);
    return event.error ?? event.data;
  }
  function fixture(version, overrides = {}) {
    const source = join(dir, version);
    mkdirSync(source);
    const files = [
      ["LICENSE", "example license"],
      ["data", version],
    ].map(([path, value]) => {
      writeFileSync(join(source, path), value);
      return { path, sha256: hash(value), bytes: Buffer.byteLength(value), executable: false };
    });
    const raw = JSON.stringify({
      format: 1,
      component: "image",
      protocol: 1,
      platform: "portable",
      version,
      license: "LICENSE",
      files,
      ...overrides,
    });
    writeFileSync(join(source, "component.json"), raw);
    return [source, hash(raw)];
  }
  return { run, fixture, home };
}

test("offline plan, verified install, interrupted upgrade, rollback and removal preserve user work", (t) => {
  const { run, fixture, home } = project(t);
  const first = fixture("v1"),
    second = fixture("v2");
  const selected = () => run("components").find((item) => item.component === "image");
  assert.equal(selected().installed, false);
  assert.equal(run("plan", "image", ...first).bytes, 17);
  assert.deepEqual(readdirSync(home), []);
  writeFileSync(join(home, "project.json"), "saved");
  assert.equal(run("setup", "image", ...first).version, "v1");
  assert.equal(run("setup", "image", ...first).version, "v1");
  writeFileSync(join(second[0], "data"), "xx");
  assert.equal(run("setup", "image", ...second).code, "integrity_error");
  assert.equal(selected().version, "v1");
  writeFileSync(join(second[0], "data"), "v2");
  const root = join(home, ".halleyfy", "prism", "components", "image");
  mkdirSync(join(root, ".stage-crash"));
  assert.equal(selected().version, "v1");
  assert.equal(run("setup", "image", ...second).version, "v2");
  assert.equal(run("rollback", "image").version, "v1");
  assert.equal(run("remove", "image").installed, false);
  assert.equal(selected().installed, false);
  assert.equal(readFileSync(join(home, "project.json"), "utf8"), "saved");
  assert.deepEqual(readdirSync(home).sort(), [".halleyfy", "project.json"]);
});

test("reject unexpected platforms, mismatched pins, traversal and source symlinks", (t) => {
  const { run, fixture, home } = project(t);
  const wrong = fixture("wrong", { platform: "unknown" });
  assert.equal(run("setup", "image", ...wrong).code, "incompatible_platform");
  const data = fixture("current");
  assert.equal(run("setup", "image", data[0], "0".repeat(64)).code, "integrity_error");
  assert.equal(run("setup", "../bad", ...data).code, "invalid_component");
  assert.equal(
    run("setup", "image", ...fixture("escape", { files: [{ path: "../data" }] })).code,
    "unsafe_path",
  );
  if (process.platform !== "win32") {
    rmSync(join(data[0], "data"));
    symlinkSync(join(data[0], "LICENSE"), join(data[0], "data"));
    assert.equal(run("setup", "image", ...data).code, "integrity_error");
  }
  assert.ok(!readdirSync(home).includes(".agents"));
});

test("a host-provided trust key rejects forged component manifests", async (t) => {
  const { fixture } = project(t);
  const [source, pin] = fixture("v1");
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const options = { preview: true, publicKey: publicKey.export({ format: "pem", type: "spki" }) };
  writeFileSync(
    join(source, "component.sig"),
    sign(null, readFileSync(join(source, "component.json")), privateKey),
  );
  assert.equal((await setup("image", source, pin, options)).digest, pin);
  writeFileSync(join(source, "component.sig"), Buffer.alloc(64));
  await assert.rejects(setup("image", source, pin, options), { code: "invalid_signature" });
});

test("legacy segmentation workers are inert and remain explicitly removable", async (t) => {
  const { run, fixture, home } = project(t);
  const supported = ["runtime", "renderer", "image", "ffmpeg", "browser"];
  const names = () => run("components").map((item) => item.component);
  assert.deepEqual(names(), supported);
  writeFileSync(join(home, "approved-mask.png"), "saved");
  for (const component of ["portrait", "product"]) {
    const [source, digest] = fixture(component, { component });
    const dir = join(home, ".halleyfy", "prism", "components", component);
    mkdirSync(dir, { recursive: true });
    renameSync(source, join(dir, digest));
    writeFileSync(join(dir, "current.json"), JSON.stringify({ active: digest, previous: null }));
    const item = run("components").find((entry) => entry.component === component);
    assert.ok(item.installed && item.retired);
    assert.ok(!("setup" in item));
    for (const command of ["plan", "setup", "rollback"]) {
      const error = run(command, component, ...(command === "rollback" ? [] : [source, digest]));
      assert.equal(error.code, "component_retired");
      assert.match(error.remedy, /mask.*Halleyfy/);
    }
    await assert.rejects(verifiedRuntime([digest], component), { code: "component_retired" });
    assert.ok(names().includes(component));
    assert.deepEqual(run("remove", component), { component, installed: false });
    assert.deepEqual(names(), supported);
    assert.equal(readFileSync(join(home, "approved-mask.png"), "utf8"), "saved");
  }
});
