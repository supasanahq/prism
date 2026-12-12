import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, realpath, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const limits = {
  count: 256,
  asset: 512 * 1024 * 1024,
  total: 1024 * 1024 * 1024,
  svg: 1024 * 1024,
};
const names =
  /^assets\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}\.(png|jpe?g|webp|svg|mp4|webm|mov|wav|mp3|woff2|otf|ttf)$/;
const ids = /^[a-z][a-z0-9_-]{0,63}$/;
const device = /^assets\/(con|prn|aux|nul|com[0-9]|lpt[0-9])\./i;
export class AssetError extends Error {
  constructor(code, index) {
    super("Unable to stage a declared project asset.");
    this.code = code;
    this.field = index === undefined ? "assets" : "assets[" + index + "]";
  }
}
function check(condition, code, index) {
  if (!condition) throw new AssetError(code, index);
}
function detect(bytes, ext) {
  const head = bytes.subarray(0, 16).toString("latin1");
  switch (ext) {
    case "png":
      return head.startsWith("\x89PNG\r\n\x1a\n");
    case "jpg":
    case "jpeg":
      return head.startsWith("\xff\xd8\xff");
    case "webp":
      return head.startsWith("RIFF") && head.slice(8, 12) === "WEBP";
    case "wav":
      return head.startsWith("RIFF") && head.slice(8, 12) === "WAVE";
    case "mp3":
      return head.startsWith("ID3") || (bytes[0] === 255 && (bytes[1] & 224) === 224);
    case "mov":
    case "mp4":
      return head.slice(4, 8) === "ftyp";
    case "webm":
      return head.startsWith("\x1a\x45\xdf\xa3");
    case "woff2":
      return head.startsWith("wOF2");
    case "ttf":
      return head.startsWith("\x00\x01\x00\x00");
    case "otf":
      return head.startsWith("OTTO");
    case "svg":
      return true;
    default:
      return false;
  }
}

// Accept a deliberately small, static SVG grammar. Active markup, references,
// CSS and XML entities must be flattened by the author before import.
function geometry(bytes, index) {
  const xml = new TextDecoder("utf-8", { fatal: true }).decode(bytes).trim();
  const element = /<(\/?)(svg|g|path|circle|rect|ellipse|line|polyline|polygon)([^<>]*?)\s*(\/?)>/y;
  const attribute = /\s+([a-zA-Z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
  const stack = [];
  let offset = 0,
    count = 0;
  while (offset < xml.length) {
    element.lastIndex = offset;
    const match = element.exec(xml);
    check(match && ++count <= 10000, "unsafe_svg", index);
    const [, close, tag, attrs, empty] = match;
    if (close) {
      check(!empty && !attrs.trim() && stack.pop() === tag, "unsafe_svg", index);
    } else {
      check((offset === 0) === (tag === "svg") && stack.length < 64, "unsafe_svg", index);
      const used = new Set();
      let cursor = 0;
      while (cursor < attrs.length) {
        attribute.lastIndex = cursor;
        const attr = attribute.exec(attrs);
        check(attr && !used.has(attr[1]), "unsafe_svg", index);
        const key = attr[1],
          value = attr[2] ?? attr[3];
        used.add(key);
        if (key === "xmlns")
          check(tag === "svg" && value === "http://www.w3.org/2000/svg", "unsafe_svg", index);
        else if (["fill", "stroke"].includes(key))
          check(/^(?:#[0-9a-f]{3,8}|[a-z]+)$/i.test(value), "unsafe_svg", index);
        else if (["d", "points", "transform"].includes(key))
          check(/^[A-Za-z0-9., +()\t\r\n-]+$/.test(value), "unsafe_svg", index);
        else
          check(
            /^(?:viewBox|width|height|opacity|fill-opacity|stroke-width|stroke-opacity|r|rx|ry|cx|cy|x[12]?|y[12]?)$/.test(
              key,
            ) && /^[0-9eE., +%\t\r\n-]+$/.test(value),
            "unsafe_svg",
            index,
          );
        cursor = attribute.lastIndex;
      }
      if (!empty) stack.push(tag);
    }
    offset = element.lastIndex;
    while (offset < xml.length && /\s/.test(xml[offset])) offset++;
    check(stack.length > 0 || offset === xml.length, "unsafe_svg", index);
  }
  check(count > 0 && !stack.length, "unsafe_svg", index);
}

async function copyAsset(root, stage, asset, index, budget, signal) {
  const path = join(root, asset.path);
  const ext = asset.path.split(".").at(-1);
  const info = await lstat(path);
  check(info.isFile() && info.nlink === 1 && (await realpath(path)) === path, "unsafe_path", index);
  check(
    info.size > 0 && info.size <= Math.min(budget, ext === "svg" ? limits.svg : limits.asset),
    "asset_limit",
    index,
  );
  const input = await open(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
  const filename = asset.id + "." + ext;
  const hash = createHash("sha256");
  let size = 0;
  try {
    const pinned = await input.stat();
    check(
      pinned.isFile() && pinned.dev === info.dev && pinned.ino === info.ino && pinned.nlink === 1,
      "unsafe_path",
      index,
    );
    const out = await open(join(stage, filename), "wx", 0o600);
    const svg = [];
    try {
      for await (const buf of input.createReadStream({
        autoClose: false,
        end: info.size - 1,
        signal,
      })) {
        signal?.throwIfAborted();
        if (!size) check(detect(buf, ext), "invalid_format", index);
        size += buf.length;
        check(size <= info.size, "asset_limit", index);
        hash.update(buf);
        if (ext === "svg") svg.push(buf);
        await out.writeFile(buf);
      }
    } finally {
      await out.close();
    }
    if (ext === "svg") geometry(Buffer.concat(svg), index);
    check(size === info.size && hash.digest("hex") === asset.sha256, "asset_changed", index);
  } finally {
    await input.close();
  }
  return { id: asset.id, filename, sha256: asset.sha256, bytes: size };
}

export function restrictedEnvironment(stage) {
  return {
    HOME: stage,
    USERPROFILE: stage,
    TMPDIR: stage,
    TMP: stage,
    TEMP: stage,
    LANG: "C",
    TZ: "UTC",
    DO_NOT_TRACK: "1",
  };
}

export async function withStagedAssets(workspace, assets, consume, { signal } = {}) {
  signal?.throwIfAborted();
  check(Array.isArray(assets) && assets.length <= limits.count, "asset_limit");
  const root = await realpath(workspace);
  const seen = new Set();
  for (const [index, asset] of assets.entries()) {
    check(
      typeof asset?.id === "string" &&
        ids.test(asset.id) &&
        !device.test("assets/" + asset.id + ".") &&
        !seen.has(asset.id),
      "invalid_asset",
      index,
    );
    seen.add(asset.id);
    check(
      typeof asset.path === "string" && names.test(asset.path) && !device.test(asset.path),
      "unsafe_path",
      index,
    );
    check(
      typeof asset.sha256 === "string" && /^[a-f0-9]{64}$/.test(asset.sha256),
      "invalid_digest",
      index,
    );
  }
  if (assets.length) check((await lstat(join(root, "assets"))).isDirectory(), "unsafe_path");
  const stage = await mkdtemp(join(tmpdir(), "prism-render-"));
  const files = [];
  try {
    let remaining = limits.total;
    for (const [index, asset] of assets.entries()) {
      signal?.throwIfAborted();
      try {
        const file = await copyAsset(root, stage, asset, index, remaining, signal);
        files.push(file);
        remaining -= file.bytes;
      } catch (error) {
        signal?.throwIfAborted();
        if (error instanceof AssetError) throw error;
        throw new AssetError(error.code === "ENOENT" ? "missing_asset" : "invalid_asset", index);
      }
    }
    signal?.throwIfAborted();
    return await consume({ stage, files, env: restrictedEnvironment(stage), signal });
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
