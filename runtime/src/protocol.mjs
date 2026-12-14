import { AssetError, withStagedAssets } from "./stage.mjs";
import { DocumentError } from "./document.mjs";
import { projectInputs, projectOperation, projectWrites } from "./project.mjs";
import { discover } from "./components.mjs";
import manifest from "../package.json" with { type: "json" };

export const MAX_BYTES = 1024 * 1024;
const protocol = 1;
const runtime = { name: "prism", version: manifest.version, contract: "prism/1" };
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const validId = (id) => typeof id === "string" && /^[a-zA-Z0-9._:-]{1,96}$/.test(id);
const noExtra = (obj, allowed) => Object.keys(obj).every((field) => allowed.includes(field));

export function failure(id, code, field, message, remedy, retryable = false) {
  return { id, protocol, type: "error", error: { code, field, message, remedy, retryable } };
}

export function localOperation(input, result, writes = false) {
  return { input, result, execution: "local", cost_usd: 0, uploads: false, writes };
}

const operations = {
  ...Object.fromEntries(
    Object.entries(projectInputs).map(([op, input]) => [
      op,
      localOperation(input, op.slice(8) + "-result", projectWrites(op)),
    ]),
  ),
  hello: localOperation({ versions: "integer[]" }, "runtime-negotiation"),
  capabilities: localOperation({}, "capability-list"),
  "assets.check": localOperation({ assets: "array<{id,path,sha256}>" }, "verified-files"),
};

export function validate(request, available = operations) {
  const id = isObject(request) && validId(request.id) ? request.id : null;
  if (!id || !noExtra(request, ["id", "protocol", "op", "params"])) {
    return failure(
      id,
      "invalid_request",
      "request",
      "Expected a request with a short ID.",
      "Use the documented request shape.",
    );
  }
  if (request.protocol !== protocol) {
    return failure(
      id,
      "incompatible_protocol",
      "protocol",
      "Expected protocol 1.",
      "Negotiate protocol 1 or install a compatible release.",
    );
  }
  if (request.op === "image.cutout") {
    return failure(
      id,
      "local_model_retired",
      "op",
      "Local image AI has been retired.",
      "Use an approved mask offline or request separately authorized isolation through Halleyfy.",
    );
  }
  if (typeof request.op !== "string" || !Object.hasOwn(available, request.op)) {
    return failure(
      id,
      "unknown_operation",
      "op",
      "Operation unavailable.",
      "List installed capabilities.",
    );
  }
  const params = request.params;
  if (!isObject(params) || !noExtra(params, Object.keys(available[request.op].input))) {
    return failure(
      id,
      "invalid_params",
      "params",
      "Unexpected parameters.",
      "Check the operation's input descriptor.",
    );
  }
  if (request.op === "hello") {
    const versions = params.versions;
    if (!Array.isArray(versions) || !versions.length || !versions.every(Number.isSafeInteger)) {
      return failure(
        id,
        "invalid_params",
        "params.versions",
        "Expected a nonempty integer array.",
        "Pass supported protocol versions.",
      );
    }
    if (!versions.includes(protocol)) {
      return failure(
        id,
        "incompatible_protocol",
        "params.versions",
        "No shared version.",
        "Select a runtime supporting your host.",
      );
    }
  }
}

export async function* dispatch(request) {
  const error = validate(request);
  if (error) {
    yield error;
    return;
  }
  const envelope = { id: request.id, protocol };
  if (request.op === "capabilities") {
    yield { ...envelope, type: "progress", phase: "discovery", percent: 0 };
  }
  if (Object.hasOwn(projectInputs, request.op)) {
    try {
      const data = await projectOperation(process.cwd(), request.op, request.params);
      yield { ...envelope, type: "result", data };
    } catch (issue) {
      if (!(issue instanceof DocumentError)) throw issue;
      yield failure(request.id, issue.code, issue.field, issue.message, issue.remedy);
    }
    return;
  }
  if (request.op === "assets.check") {
    try {
      const files = await withStagedAssets(
        process.cwd(),
        request.params.assets,
        ({ files }) => files,
      );
      yield { ...envelope, type: "result", data: { files } };
    } catch (error) {
      const issue = error instanceof AssetError ? error : new AssetError("asset_io");
      yield failure(
        request.id,
        issue.code,
        issue.field,
        issue.message,
        "Verify the approved assets directory, format and digest.",
      );
    }
    return;
  }
  const data = { runtime, supported: [protocol], operations };
  if (request.op === "hello") {
    yield { ...envelope, type: "result", data: { ...data, selected: protocol } };
    return;
  }
  data.components = await discover();
  yield { ...envelope, type: "progress", phase: "discovery", percent: 100 };
  yield { ...envelope, type: "result", data };
}

export async function* requests(stream) {
  const buffer = Buffer.alloc(MAX_BYTES);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let oversized = false;
  function parse() {
    if (oversized)
      return failure(
        null,
        "request_too_large",
        "request",
        "Request exceeds 1 MiB.",
        "Use asset references.",
      );
    try {
      return { request: JSON.parse(decoder.decode(buffer.subarray(0, size))) };
    } catch {
      return failure(
        null,
        "invalid_json",
        "request",
        "Invalid UTF-8 JSON.",
        "Send one complete JSON object per line.",
      );
    }
  }
  for await (const chunk of stream) {
    let start = 0;
    while (start < chunk.length) {
      const newline = chunk.indexOf(10, start);
      const end = newline === -1 ? chunk.length : newline;
      if (size + end - start > MAX_BYTES) oversized = true;
      if (!oversized) size += chunk.copy(buffer, size, start, end);
      if (newline === -1) break;
      yield parse();
      size = 0;
      oversized = false;
      start = end + 1;
    }
  }
  if (size || oversized) yield parse();
}
