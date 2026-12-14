import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { dirname, extname, join } from "node:path";
import {
  copyFile,
  link,
  lstat,
  mkdir,
  mkdtemp,
  open,
  realpath,
  rename,
  rm,
  rmdir,
  unlink,
} from "node:fs/promises";
import { DocumentError, documentHash, initialDocument, validateDocument } from "./document.mjs";
import { AssetError, withStagedAssets } from "./stage.mjs";

import { timeline, split } from "./timeline.mjs";
import { design } from "./templates.mjs";
const MAX_DOC = 512 * 1024;
const hashPattern = /^[0-9a-f]{64}$/;
export const projectInputs = {
  "project.init": {
    id: "optional ID",
    document: "optional Prism v1",
    template: "optional product design with assets, font, logo, product and headlines",
  },
  "project.validate": { document: "optional Prism v1" },
  "project.inspect": {},
  "project.split": {
    base: "sha256",
    layer: "video ID",
    frame: "first frame on right",
    right: "new layer ID",
  },
  "project.edit": { base: "sha256", edits: "array<{id,set}>" },
  "project.restore": { base: "sha256", revision: "sha256" },
  "project.still": { base: "sha256", asset: "reviewed selection ID" },
  "project.import": { base: "sha256", asset: "approved asset record" },
  "project.export": { base: "sha256" },
};
export const projectWrites = (op) => op !== "project.validate" && op !== "project.inspect";
function check(ok, code, field, remedy) {
  if (!ok) throw new DocumentError(code, field, remedy);
}
function revision(value, key = "base") {
  check(
    typeof value === "string" && hashPattern.test(value),
    "invalid_revision",
    key,
    "Use the SHA-256 revision from project.inspect.",
  );
  return value;
}
async function stat(path) {
  try {
    return await lstat(path);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}
async function directory(root, name, create = false) {
  const path = join(root, name);
  if (create)
    try {
      await mkdir(path, { mode: 0o700 });
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    }
  check(
    (await stat(path))?.isDirectory() && (await realpath(path)) === path,
    "unsafe_path",
    name,
    "Use a real project subdirectory without links.",
  );
  return path;
}
async function read(path) {
  const info = await stat(path);
  check(info, "project_missing", "project", "Check the project directory and required revision.");
  check(
    info.isFile() && info.nlink === 1 && info.size <= MAX_DOC && (await realpath(path)) === path,
    "unsafe_path",
    "project",
    "Use an unlinked regular Prism file under 512 KiB.",
  );
  const file = await open(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
  try {
    const actual = await file.stat();
    check(
      actual.ino === info.ino &&
        actual.dev === info.dev &&
        actual.size === info.size &&
        actual.nlink === 1,
      "unsafe_path",
      "project",
      "The file changed while opening. Inspect it again.",
    );
    const bytes = Buffer.alloc(info.size + 1);
    const result = await file.read(bytes, 0, bytes.length, 0);
    check(
      result.bytesRead === info.size,
      "project_changed",
      "project",
      "Inspect the project again.",
    );
    let data;
    try {
      data = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, info.size)),
      );
    } catch {
      throw new DocumentError("invalid_document", "project", "Supply valid UTF-8 JSON.");
    }
    return validateDocument(data);
  } finally {
    await file.close();
  }
}

function encode(doc) {
  const bytes = Buffer.from(JSON.stringify(doc, null, 2) + "\n");
  check(
    bytes.length <= MAX_DOC,
    "project_limit",
    "document",
    "Keep project JSON within 512 KiB. Use references for large media.",
  );
  return bytes;
}
async function atomic(path, bytes, replace = false) {
  const temp = join(dirname(path), ".prism-" + randomUUID() + ".tmp");
  const handle = await open(temp, "wx", 0o600);
  try {
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (replace) await rename(temp, path);
    else await link(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}
async function snapshot(history, doc) {
  const digest = documentHash(doc),
    path = join(history, digest + ".json");
  if (await stat(path)) {
    check(
      documentHash(await read(path)) === digest,
      "corrupt_history",
      "history",
      "Restore the original snapshot from a trusted copy.",
    );
  } else await atomic(path, encode(doc));
  return digest;
}
async function validated(root, doc) {
  validateDocument(doc);
  encode(doc);
  const returned = await withStagedAssets(root, doc.assets, ({ files }) => files);
  const fonts = doc.assets
    .filter((a) => /\.(otf|woff2|ttf)$/.test(a.path))
    .map((asset) => ({ id: asset.id, sha256: asset.sha256 }));
  return { revision: documentHash(doc), assets: returned.length, fonts, timeline: timeline(doc) };
}
function changes(doc, edits) {
  check(
    Array.isArray(edits) && edits.length > 0 && edits.length <= 256,
    "invalid_edits",
    "edits",
    "Supply 1 to 256 named changes.",
  );
  const next = structuredClone(doc);
  const layers = next.scenes.flatMap((scene) => scene.layers);
  const items = [...layers, ...next.tracks, ...next.captions, ...next.posters, ...next.outputs];
  for (const [i, edit] of edits.entries()) {
    const key = "edits[" + i + "]";
    const item = items.find((item) => item.id === edit?.id);
    check(
      item,
      "missing_reference",
      key + ".id",
      "Select an existing layer, audio track, caption, poster or output.",
    );
    check(
      !item.locked,
      "locked_layer",
      key + ".id",
      "Keep the protected source unchanged. Choose an unlocked layer.",
    );
    check(
      Object.keys(edit).length === 2 &&
        edit.set &&
        typeof edit.set === "object" &&
        !Array.isArray(edit.set) &&
        Object.keys(edit.set).length > 0,
      "invalid_edits",
      key,
      "Supply id and set.",
    );
    for (const [name, value] of Object.entries(edit.set)) {
      check(
        !["id", "kind", "locked", "__proto__", "constructor", "prototype"].includes(name),
        "invalid_edits",
        key + ".set",
        "Edit only mutable fields. IDs, kinds and locks are preserved.",
      );
      item[name] = value;
    }
  }
  return validateDocument(next);
}

async function ingest(root, doc, asset) {
  const next = structuredClone(doc);
  next.assets.push(asset);
  validateDocument(next);
  check(asset.rights !== "revoked", "rights_revoked", "asset", "Use an approved source.");
  // Multiple recipes can legitimately produce identical bytes (e.g. a bypass).
  const dest =
    "assets/" +
    (asset.still
      ? createHash("sha256")
          .update(asset.id + ":" + asset.sha256)
          .digest("hex")
      : asset.sha256) +
    extname(asset.path);
  await withStagedAssets(root, [asset], async ({ stage, files }) => {
    const target = join(root, dest);
    if (!(await stat(target))) {
      const temp = join(root, "assets", ".prism-" + randomUUID() + ".tmp");
      await copyFile(join(stage, files[0].filename), temp, constants.COPYFILE_EXCL);
      try {
        await link(temp, target);
      } finally {
        await unlink(temp);
      }
    }
  });
  next.assets[next.assets.length - 1] = { ...asset, path: dest };
  return validateDocument(next);
}

async function pack(root, doc) {
  const denied = doc.assets.findIndex(
    (a) => !a.redistribute || a.rights === "revoked" || a.rights === "local-only",
  );
  check(
    denied === -1,
    "redistribution_denied",
    "assets[" + denied + "]",
    "Obtain redistribution rights before packaging. The original remains local.",
  );
  const revision = documentHash(doc);
  const folder = await directory(root, "packages", true);
  const name = doc.id + "-" + revision;
  const target = join(folder, name);
  check(
    !(await stat(target)),
    "output_exists",
    "packages",
    "The package already exists. Inspect the existing copy.",
  );
  return withStagedAssets(root, doc.assets, async ({ stage, files }) => {
    const tmp = await mkdtemp(join(folder, ".prism-"));
    try {
      await mkdir(join(tmp, "assets"), { mode: 0o700 });
      for (const [i, asset] of doc.assets.entries())
        await copyFile(
          join(stage, files[i].filename),
          join(tmp, asset.path),
          constants.COPYFILE_EXCL,
        );
      await atomic(join(tmp, "prism.json"), encode(doc));
      await atomic(
        join(tmp, "assets.json"),
        Buffer.from(JSON.stringify(doc.assets, null, 2) + "\n"),
      );
      await validated(tmp, await read(join(tmp, "prism.json")));
      await rename(tmp, target);
      return { revision, path: "packages/" + name, assets: files.length };
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
}

async function transact(root, op, params) {
  const path = join(root, "prism.json");
  if (op === "project.validate")
    return validated(root, Object.hasOwn(params, "document") ? params.document : await read(path));
  if (op === "project.inspect") {
    const document = await read(path);
    return { revision: documentHash(document), document };
  }
  const lock = join(root, ".prism-write");
  try {
    await mkdir(lock, { mode: 0o700 });
  } catch (e) {
    if (e.code === "EEXIST")
      throw new DocumentError(
        "project_busy",
        "project",
        "Another writer holds the project lock. Inspect after it finishes.",
      );
    throw e;
  }
  try {
    let prior, next;
    if (op === "project.init") {
      check(
        !(await stat(path)),
        "project_exists",
        "project",
        "Inspect the existing project or choose an empty directory.",
      );
      check(
        Object.keys(params).length <= 1,
        "invalid_params",
        "params",
        "Choose an ID, a template brief or a complete document.",
      );
      next = Object.hasOwn(params, "template")
        ? design(params.template)
        : Object.hasOwn(params, "document")
          ? validateDocument(params.document)
          : initialDocument(params.id);
    } else {
      prior = await read(path);
      check(
        revision(params.base) === documentHash(prior),
        "stale_revision",
        "base",
        "Inspect the latest revision and rebase your changes.",
      );
      if (op === "project.export") return await pack(root, prior);
      if (op === "project.split") next = split(prior, params);
      else if (op === "project.edit") next = changes(prior, params.edits);
      else if (op === "project.import") next = await ingest(root, prior, params.asset);
      else if (op === "project.still") {
        next = structuredClone(prior);
        const selection = next.assets.find((a) => a.id === params.asset);
        check(
          selection?.still?.action === "select" && selection.rights !== "revoked",
          "invalid_selection",
          "asset",
          "Review a saved selection before accepting it.",
        );
        selection.still.accepted = true;
      } else if (op === "project.restore") {
        const history = await directory(root, "history");
        next = await read(join(history, revision(params.revision, "revision") + ".json"));
        check(
          documentHash(next) === params.revision && next.id === prior.id,
          "corrupt_history",
          "revision",
          "Check the original snapshot and project ID.",
        );
      } else
        throw new DocumentError("unknown_operation", "op", "List supported project operations.");
    }
    const result = await validated(root, next);
    const history = await directory(root, "history", true);
    if (prior) await snapshot(history, prior);
    await snapshot(history, next);
    if (prior)
      check(
        documentHash(await read(path)) === params.base,
        "stale_revision",
        "base",
        "The active project changed during validation. Inspect again.",
      );
    await atomic(path, encode(next), !!prior);
    return { ...result, previous: prior ? params.base : null };
  } finally {
    await rmdir(lock);
  }
}

export async function projectOperation(workspace, op, params) {
  try {
    return await transact(await realpath(workspace), op, params);
  } catch (error) {
    if (error instanceof DocumentError) throw error;
    if (error instanceof AssetError)
      throw new DocumentError(
        error.code,
        error.field,
        "Check the declared source, digest, formatting and project-relative asset path.",
      );
    throw new DocumentError(
      "project_io",
      "project",
      "Check workspace permissions, space and the current revision.",
    );
  }
}
