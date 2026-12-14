import { createHash, createPublicKey, randomUUID, verify } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { readdir, lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { pipeline } from "node:stream/promises";

const supported = ["runtime", "renderer", "image", "ffmpeg", "browser"];
const retired = ["portrait", "product"];
const names = [...supported, ...retired];

// A legacy release may only be inspected or explicitly removed. Reject it
// before looking at a supplied file path or walking any managed installation.
function requireSupported(name) {
  if (retired.includes(name))
    throw new ComponentError(
      "component_retired",
      "Use an approved mask offline or request separately authorized isolation through Halleyfy.",
    );
  requireValue(supported.includes(name));
}
const platform = process.platform + "-" + process.arch;
const digest = /^[a-f0-9]{64}$/;
const sha = (data) => createHash("sha256").update(data).digest("hex");
const limit = 2 ** 32;
const validName = (name) => typeof name === "string" && names.includes(name);

export class ComponentError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
function requireValue(value, code = "invalid_component") {
  if (!value)
    throw new ComponentError(
      code,
      "Component validation failed. Check the release manifest, platform and verified digest.",
    );
}
async function stat(path) {
  try {
    return await lstat(path);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}
async function directory(path, create = false) {
  if (create) {
    try {
      await mkdir(path, { mode: 0o700 });
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    }
  }
  const info = await stat(path);
  if (!info) return false;
  requireValue(info.isDirectory(), "unsafe_path");
  return true;
}
async function root(name, create = false) {
  requireValue(validName(name));
  let path = homedir();
  for (const part of [".halleyfy", "prism", "components", name]) {
    path = join(path, part);
    if (!(await directory(path, create))) return null;
  }
  return path;
}
async function smallFile(path, max = 1024 * 1024) {
  const info = await stat(path);
  requireValue(info?.isFile() && info.size <= max, "unsafe_path");
  return readFile(path);
}
function decode(buffer) {
  try {
    return JSON.parse(buffer.toString("utf8"));
  } catch {
    throw new ComponentError("invalid_component", "Expected a valid component manifest.");
  }
}
function validDigest(value) {
  return typeof value === "string" && digest.test(value);
}
function validPath(path) {
  return (
    typeof path === "string" &&
    path.length <= 512 &&
    path
      .split("/")
      .every(
        (part) =>
          /^[a-zA-Z0-9_][a-zA-Z0-9_.+-]*$/.test(part) &&
          !part.endsWith(".") &&
          !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part),
      )
  );
}
function parseManifest(bytes, name) {
  const m = decode(bytes);
  requireValue(m?.format === 1 && m.component === name && m.protocol === 1);
  requireValue(m.platform === platform || m.platform === "portable", "incompatible_platform");
  requireValue(typeof m.version === "string" && /^[\w.+-]{1,80}$/.test(m.version));
  requireValue(Array.isArray(m.files) && m.files.length > 0 && m.files.length <= 4096);
  const seen = new Set(["component.json"]);
  let total = 0;
  for (const file of m.files) {
    requireValue(validPath(file?.path) && !seen.has(file.path.toLowerCase()), "unsafe_path");
    requireValue(validDigest(file.sha256) && Number.isSafeInteger(file.bytes) && file.bytes >= 0);
    requireValue(typeof file.executable === "boolean" && (total += file.bytes) <= limit);
    seen.add(file.path.toLowerCase());
  }
  requireValue(
    validPath(m.license) && m.files.some((file) => file.path === m.license && file.bytes > 0),
  );
  return { manifest: m, bytes: total };
}

async function verifiedFile(source, file, stage) {
  let current = source;
  for (const part of file.path.split("/").slice(0, -1)) {
    current = join(current, part);
    requireValue(await directory(current), "unsafe_path");
  }
  const path = join(source, file.path);
  const info = await stat(path);
  requireValue(info?.isFile() && info.size === file.bytes, "integrity_error");
  const input = createReadStream(path, { end: file.bytes });
  const hash = createHash("sha256");
  let size = 0;
  const consume = async function* (stream) {
    for await (const buf of stream) {
      size += buf.length;
      requireValue(size <= file.bytes, "integrity_error");
      hash.update(buf);
      yield buf;
    }
  };
  if (stage) {
    const out = join(stage, file.path);
    await mkdir(dirname(out), { recursive: true, mode: 0o700 });
    await pipeline(
      input,
      consume,
      createWriteStream(out, { flags: "wx", mode: file.executable ? 0o700 : 0o600 }),
    );
  } else {
    for await (const chunk of consume(input)) void chunk;
  }
  requireValue(size === file.bytes && hash.digest("hex") === file.sha256, "integrity_error");
}

async function readState(dir) {
  const path = join(dir, "current.json");
  if (!(await stat(path))) return { active: null, previous: null };
  const state = decode(await smallFile(path, 512));
  requireValue(
    validDigest(state?.active) && (state.previous === null || validDigest(state.previous)),
    "integrity_error",
  );
  return state;
}
async function activate(dir, state) {
  const path = join(dir, randomUUID() + ".tmp");
  await writeFile(path, JSON.stringify(state), { mode: 0o600, flag: "wx" });
  await rename(path, join(dir, "current.json"));
}
async function inspect(dir, name, id, full = false) {
  const source = join(dir, id);
  requireValue(await directory(source), "integrity_error");
  const bytes = await smallFile(join(source, "component.json"));
  requireValue(sha(bytes) === id, "integrity_error");
  const parsed = parseManifest(bytes, name);
  if (full) for (const file of parsed.manifest.files) await verifiedFile(source, file);
  return {
    component: name,
    version: parsed.manifest.version,
    platform: parsed.manifest.platform,
    bytes: parsed.bytes,
    digest: id,
  };
}

// Hosts supply pins from their own release catalog, never from project input.
export async function verifiedRuntime(pins, component = "runtime") {
  requireSupported(component);
  requireValue(["runtime", "renderer", "image"].includes(component));
  const dir = await root(component);
  const current = dir && (await readState(dir));
  requireValue(current?.active, component + "_missing");
  requireValue(Array.isArray(pins) && pins.includes(current.active), "untrusted_runtime");
  const info = await inspect(dir, component, current.active, true);
  return { ...info, entry: join(dir, current.active, "bin", "prism.mjs") };
}

export async function discover() {
  const result = [];
  for (const name of names) {
    const item = {
      component: name,
      installed: false,
      bytes: null,
      platform,
      ...(retired.includes(name)
        ? { retired: true }
        : { setup: "prism setup " + name + " DIRECTORY MANIFEST_SHA256" }),
    };
    try {
      const dir = await root(name);
      const state = dir && (await readState(dir));
      if (state?.active)
        Object.assign(item, await inspect(dir, name, state.active), { installed: true });
    } catch {
      item.error = "invalid_installation";
    }
    if (!retired.includes(name) || item.installed) result.push(item);
  }
  return result;
}

async function plan(name, source, expected, publicKey) {
  requireSupported(name);
  requireValue(validDigest(expected));
  source = resolve(source);
  requireValue(await directory(source), "unsafe_path");
  const bytes = await smallFile(join(source, "component.json"));
  requireValue(sha(bytes) === expected, "integrity_error");
  if (publicKey) {
    const key = createPublicKey(publicKey);
    const signature = await smallFile(join(source, "component.sig"), 64);
    requireValue(
      key.asymmetricKeyType === "ed25519" && verify(null, bytes, key, signature),
      "invalid_signature",
    );
  }
  const details = parseManifest(bytes, name);
  return { ...details, raw: bytes, source };
}
export async function setup(name, source, expected, { preview = false, publicKey } = {}) {
  const next = await plan(name, source, expected, publicKey);
  const { manifest, bytes } = next;
  if (preview)
    return {
      component: name,
      version: manifest.version,
      platform: manifest.platform,
      license: manifest.license,
      bytes,
      files: manifest.files.length,
      digest: expected,
      installed: false,
    };
  const dir = await root(name, true);
  const dest = join(dir, expected);
  if (!(await stat(dest))) {
    const stage = await mkdtemp(join(dir, ".stage-"));
    try {
      for (const file of manifest.files) await verifiedFile(next.source, file, stage);
      await writeFile(join(stage, "component.json"), next.raw, { mode: 0o600, flag: "wx" });
      await rename(stage, dest);
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  }
  const info = await inspect(dir, name, expected, true);
  const current = await readState(dir);
  if (current.active !== expected)
    await activate(dir, { active: expected, previous: current.active });
  return { ...info, installed: true };
}
export async function rollback(name) {
  requireSupported(name);
  const dir = await root(name);
  const current = dir && (await readState(dir));
  requireValue(current?.previous, "no_previous_release");
  const info = await inspect(dir, name, current.previous, true);
  await activate(dir, { active: current.previous, previous: current.active });
  return { ...info, installed: true };
}
export async function remove(name) {
  const dir = await root(name);
  if (dir) {
    const current = await readState(dir);
    const managed = [];
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !validDigest(entry.name)) continue;
      const folder = join(dir, entry.name);
      const raw = await smallFile(join(folder, "component.json"));
      requireValue(sha(raw) === entry.name, "integrity_error");
      parseManifest(raw, name);
      managed.push(folder);
    }
    if (current.active) await rm(join(dir, "current.json"));
    for (const folder of managed) await rm(folder, { recursive: true });
  }
  return { component: name, installed: false };
}
export async function componentCommand(args) {
  const [op, name, source, expected] = args;
  if (op === "components" && args.length === 1) return discover();
  if (op === "remove" && args.length === 2) return remove(name);
  if (["plan", "setup", "rollback"].includes(op)) requireSupported(name);
  if (op === "rollback" && args.length === 2) return rollback(name);
  if ((op === "setup" || op === "plan") && args.length === 4)
    return setup(name, source, expected, { preview: op === "plan" });
  throw new ComponentError("invalid_arguments", "Use prism --help for component commands.");
}
