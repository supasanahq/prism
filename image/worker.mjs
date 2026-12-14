import { constants } from "node:fs";
import { once } from "node:events";
import { join } from "node:path";
import {
  readFile,
  open,
  mkdir,
  mkdtemp,
  lstat,
  link,
  rm,
  writeFile,
  realpath,
} from "node:fs/promises";
import { requests, validate, dispatch, localOperation, failure } from "../runtime/src/protocol.mjs";
import { projectOperation } from "../runtime/src/project.mjs";
import { DocumentError, canonical } from "../runtime/src/document.mjs";
import { AssetError, withStagedAssets } from "../runtime/src/stage.mjs";
import { inspectPhoto, editPhoto, digest } from "./photo.mjs";
import { editorInput, editorRequest, renderEditor } from "./editor.mjs";
import { check } from "./geometry.mjs";

const input = { base: "sha256", asset: "project raster ID" };
const operations = {
  hello: localOperation({ versions: "integer[]" }, "runtime-negotiation"),
  capabilities: localOperation({}, "capability-list"),
  "image.inspect": localOperation(input, "oriented-image-report"),
  "image.edit": {
    ...localOperation(
      { ...input, mask: "optional alpha asset ID", recipe: "image/1" },
      "image-receipt",
      true,
    ),
    transforms: ["autoOrient", "crop", "perspective", "mirror", "rotate", "resize"],
    adjustments: [
      "exposure",
      "contrast",
      "saturation",
      "temperature",
      "grain",
      "vignette",
      "blur",
      "sharpen",
    ],
    formats: ["png", "jpeg", "webp"],
    metadata: ["strip"],
    mask: ["alpha"],
  },
  "image.still": {
    ...localOperation(editorInput, "image-receipt", true),
    formats: ["png"],
    metadata: ["strip"],
  },
};
const controller = new AbortController();
process.once("SIGTERM", () => controller.abort());
process.once("SIGINT", () => controller.abort());

// A duplicate still recipe can be replayed while planning or resuming a job.
// Never overwrite an existing export, follow a symlink or reuse modified bytes.
async function matches(path, bytes, signal) {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size !== bytes.length) return false;
  const file = await open(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
  try {
    const pinned = await file.stat();
    return (
      pinned.dev === stat.dev &&
      pinned.ino === stat.ino &&
      pinned.nlink === 1 &&
      pinned.isFile() &&
      pinned.size === bytes.length &&
      (await file.readFile({ signal })).equals(bytes)
    );
  } finally {
    await file.close();
  }
}

async function publish(workspace, name, bytes, signal, reusable = false) {
  const dir = join(workspace, "renders");
  try {
    await mkdir(dir, { mode: 0o700 });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  check(
    (await lstat(dir)).isDirectory() && (await realpath(dir)) === dir,
    "output",
    "Use a local renders directory.",
    "unsafe_output",
  );
  const temp = await mkdtemp(join(dir, ".prism-"));
  try {
    const file = join(temp, name);
    await writeFile(file, bytes, { flag: "wx", mode: 0o600, signal });
    signal.throwIfAborted();
    try {
      await link(file, join(dir, name));
    } catch (e) {
      if (e.code === "EEXIST" && reusable && (await matches(join(dir, name), bytes, signal)))
        return "renders/" + name;
      if (e.code === "EEXIST")
        throw new DocumentError(
          "output_exists",
          "output",
          "Inspect the existing export or change the recipe.",
        );
      throw e;
    }
    return "renders/" + name;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

async function photo({ op, params }, signal) {
  const workspace = await realpath(process.cwd());
  const { revision, document } = await projectOperation(workspace, "project.inspect", {});
  check(revision === params.base, "base", "Inspect the current revision.", "stale_revision");
  const request = op === "image.still" ? editorRequest(params) : null;
  const ids = request?.ids ?? new Map([[params.asset, "asset"]]);
  if (!request && params.mask !== undefined) ids.set(params.mask, "mask");
  const assets = Array.from(ids, ([id, key]) => {
    const a = document.assets.find((a) => a.id === id);
    check(
      a && /\.(jpe?g|png|webp)$/.test(a.path),
      key,
      "Use a declared raster ID.",
      "missing_reference",
    );
    check(a.rights !== "revoked", key, "Use an approved source.", "rights_revoked");
    return a;
  });
  if (op === "image.edit" || (request && ["cutout", "composite", "adjust"].includes(params.action)))
    check(
      !document.scenes.some((s) =>
        s.layers.some((l) => l.locked && (l.asset === params.asset || l.mask === params.asset)),
      ),
      "asset",
      "Edit an unlocked background separately. Keep the approved foreground and mask unchanged.",
      "locked_layer",
    );
  return withStagedAssets(
    workspace,
    assets,
    async ({ stage, files }) => {
      check(
        files.every((f) => f.bytes <= 64 * 1024 * 1024),
        "asset",
        "Use at most 64 MiB per photo.",
        "asset_limit",
      );
      const byId = new Map(files.map((file) => [file.id, file]));
      const read = (id) => readFile(join(stage, byId.get(id).filename), { signal });
      const source = {
        revision,
        asset: params.asset,
        source_sha256: byId.get(params.asset).sha256,
      };
      if (op === "image.inspect")
        return { ...source, ...(await inspectPhoto(await read(params.asset))) };
      const { bytes: output, report } = request
        ? await renderEditor(params, request, byId, read)
        : await editPhoto(
            await read(params.asset),
            params.recipe,
            params.mask === undefined ? undefined : await read(params.mask),
          );
      const recipe_sha256 = digest(canonical(params));
      const path = await publish(
        workspace,
        params.asset + "-" + recipe_sha256 + "." + report.format,
        output,
        signal,
        request !== null,
      );
      return {
        ...source,
        mask_sha256: byId.get(params.mask)?.sha256,
        recipe_sha256,
        path,
        ...report,
      };
    },
    { signal },
  );
}
async function send(event) {
  if (!process.stdout.write(JSON.stringify(event) + "\n")) await once(process.stdout, "drain");
}
async function handle(request) {
  const invalid = validate(request, operations);
  if (invalid) return send(invalid);
  if (request.op === "hello" || request.op === "capabilities") {
    for await (const event of dispatch(request)) {
      if (event.type === "result") {
        event.data.operations = operations;
        event.data.component = "image";
      }
      await send(event);
    }
    return;
  }
  const { id, protocol } = request;
  try {
    await send({ id, protocol, type: "progress", phase: "checking", percent: 0 });
    const data = await photo(request, controller.signal);
    await send({ id, protocol, type: "progress", phase: "verified", percent: 100 });
    await send({ id, protocol, type: "result", data });
  } catch (e) {
    if (e instanceof DocumentError || e instanceof AssetError)
      return send(
        failure(
          id,
          e.code,
          e.field,
          "Unable to process the selected photo.",
          e.remedy ?? "Verify the authorized project asset and digest.",
        ),
      );
    await send(
      failure(
        id,
        controller.signal.aborted ? "cancelled" : "image_failed",
        "asset",
        "Unable to process the photo.",
        "Check file access, codecs and output space.",
      ),
    );
  }
}
for await (const item of requests(process.stdin)) {
  if ("request" in item) await handle(item.request);
  else await send(item);
  if (controller.signal.aborted) break;
}
