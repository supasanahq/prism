import { once } from "node:events";
import { join } from "node:path";
import { readFile, mkdir, mkdtemp, lstat, link, rm, writeFile, realpath } from "node:fs/promises";
import { requests, validate, dispatch, localOperation, failure } from "../runtime/src/protocol.mjs";
import { projectOperation } from "../runtime/src/project.mjs";
import { DocumentError, canonical } from "../runtime/src/document.mjs";
import { AssetError, withStagedAssets } from "../runtime/src/stage.mjs";
import { inspectPhoto, editPhoto, digest } from "./photo.mjs";
import { component, segment } from "./optional.mjs";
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
    segmentation: [],
  },
};
operations["image.cutout"] = {
  ...localOperation({ ...input, subject: "portrait | product" }, "draft-alpha-mask", true),
  segmentation: component === "image" ? [] : [component],
  available: component !== "image",
  requires: ["matching subject weights"],
  formats: ["png"],
};
if (component !== "image") {
  delete operations["image.inspect"];
  delete operations["image.edit"];
}
const controller = new AbortController();
process.once("SIGTERM", () => controller.abort());
process.once("SIGINT", () => controller.abort());

async function publish(workspace, name, bytes, signal) {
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
  if (op === "image.cutout") {
    check(
      ["product", "portrait"].includes(params.subject),
      "subject",
      "Choose portrait or product or supply an approved alpha mask.",
      "unsupported_subject",
    );
    check(
      component === "image" || params.subject === component,
      "subject",
      "Supply an approved alpha mask or install the matching model. Remote segmentation requires a separate authorized quote.",
      "unsupported_subject",
    );
  }
  const workspace = await realpath(process.cwd());
  const { revision, document } = await projectOperation(workspace, "project.inspect", {});
  check(revision === params.base, "base", "Inspect the current revision.", "stale_revision");
  const assets = ["asset", ...(params.mask === undefined ? [] : ["mask"])].map((key) => {
    const a = document.assets.find((a) => a.id === params[key]);
    check(
      a && /\.(jpe?g|png|webp)$/.test(a.path),
      key,
      "Use a declared raster ID.",
      "missing_reference",
    );
    check(a.rights !== "revoked", key, "Use an approved source.", "rights_revoked");
    return a;
  });
  if (op === "image.edit")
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
      const [bytes, mask] = await Promise.all(
        files.map((f) => readFile(join(stage, f.filename), { signal })),
      );
      const source = { revision, asset: params.asset, source_sha256: files[0].sha256 };
      if (op === "image.inspect") return { ...source, ...(await inspectPhoto(bytes)) };
      if (op === "image.cutout") {
        const { output, report } = await segment(bytes, params.subject, signal);
        const recipe_sha256 = digest(canonical({ ...params, model: report.model_sha256 }));
        const path = await publish(
          workspace,
          params.asset + "-mask-" + recipe_sha256 + ".png",
          output,
          signal,
        );
        return { ...source, recipe_sha256, path, ...report };
      }
      const { bytes: output, report } = await editPhoto(bytes, params.recipe, mask);
      const recipe_sha256 = digest(canonical(params));
      const path = await publish(
        workspace,
        params.asset + "-" + recipe_sha256 + "." + report.format,
        output,
        signal,
      );
      return { ...source, mask_sha256: files[1]?.sha256, recipe_sha256, path, ...report };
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
        event.data.component = component;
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
