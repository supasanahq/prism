import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const isObject = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const exactly = (x, keys) =>
  isObject(x) && Object.keys(x).length === keys.length && keys.every((k) => Object.hasOwn(x, k));
const sourceLimit = 384 * 1024;
const requestLimit = 1024 * 1024;
const utf8 = new TextDecoder("utf-8", { fatal: true });

class SourceError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}
function check(value, code = "invalid_source") {
  if (!value) throw new SourceError(code);
}
function parse(bytes) {
  try {
    return JSON.parse(utf8.decode(bytes));
  } catch {
    throw new SourceError("invalid_json");
  }
}
function valid(value, type) {
  if (type === "copy")
    return (
      typeof value === "string" &&
      value.length <= 2048 &&
      [...value].every((c) => c === "\n" || c === "\t" || c.charCodeAt(0) >= 32)
    );
  if (type === "color") return typeof value === "string" && /^#[a-fA-F0-9]{6}$/.test(value);
  if (type === "number") return Number.isFinite(value) && Math.abs(value) <= 32768;
  return false;
}
function bind(slots, bindings) {
  check(isObject(bindings), "invalid_bindings");
  const result = Object.create(null);
  for (const [key, value] of Object.entries(bindings)) {
    const slot = slots.find((item) => item.id === key);
    check(slot && valid(value, slot.type), "invalid_binding");
    result[key] = value;
  }
  return result;
}

// Review is separate from project data. No eval, browser, imports, path
// resolution or networking. These checks are a refusal policy, not a JS sandbox.
function inspect(bytes, approved) {
  check(bytes.length > 0 && bytes.length <= sourceLimit, "source_limit");
  check(typeof approved === "string" && digest(bytes) === approved, "approval_required");
  const source = parse(bytes);
  check(exactly(source, ["version", "html", "css", "script", "slots"]) && source.version === 1);
  const { html, css, script, slots } = source;
  check(
    typeof html === "string" &&
      html.length > 0 &&
      typeof css === "string" &&
      typeof script === "string",
  );
  check(Array.isArray(slots) && slots.length > 0 && slots.length <= 64);
  const code = [html, css, script].join("\n");
  check(
    !code.includes("\0") &&
      !/(?:https?|file|javascript|ftp|data|blob|ws|wss):|\/\/|\.\.[/\\]|@import|url\s*\(/i.test(
        code,
      ),
    "unsafe_reference",
  );
  check(
    !/<\s*(?:script|iframe|embed|object|link|base|form|meta|svg)\b|\s(?:on\w+|src|href|action|srcset)\s*=/i.test(
      html,
    ),
    "unsafe_html",
  );
  check(
    !/\b(?:fetch|WebSocket|XMLHttpRequest|sendBeacon|import|require|process|eval|Function|Worker|localStorage|sessionStorage|cookie)\b/.test(
      script,
    ),
    "unsafe_script",
  );
  const seen = new Set();
  for (const slot of slots) {
    check(
      exactly(slot, ["id", "type", "value"]) &&
        typeof slot.id === "string" &&
        /^[a-z][a-z0-9_-]{0,63}$/.test(slot.id) &&
        slot.id !== "constructor" &&
        slot.id !== "prototype" &&
        !seen.has(slot.id) &&
        valid(slot.value, slot.type),
      "invalid_slot",
    );
    seen.add(slot.id);
  }
  return slots;
}
export function sourceCommand(op, bytes, approved) {
  if (op === "render") throw new SourceError("isolation_unavailable");
  check(["import", "bind", "inspect", "recover"].includes(op), "invalid_operation");
  check(Buffer.isBuffer(bytes) && bytes.length <= requestLimit, "request_limit");
  if (op === "import") {
    const slots = inspect(bytes, approved);
    return {
      format: "prism-opaque/1",
      sha256: approved,
      bytes: bytes.toString("base64"),
      bindings: Object.fromEntries(slots.map((s) => [s.id, s.value])),
    };
  }
  const value = parse(bytes);
  if (op === "bind") check(exactly(value, ["source", "changes"]), "invalid_bindings");
  const source = op === "bind" ? value.source : value;
  check(
    exactly(source, ["format", "sha256", "bytes", "bindings"]) &&
      source.format === "prism-opaque/1" &&
      typeof source.bytes === "string" &&
      source.sha256 === approved,
    "approval_required",
  );
  const raw = Buffer.from(source.bytes, "base64");
  check(raw.toString("base64") === source.bytes);
  const slots = inspect(raw, approved);
  const bindings = bind(slots, source.bindings);
  check(Object.keys(bindings).length === slots.length, "invalid_bindings");
  if (op === "recover") return raw;
  if (op === "inspect")
    return {
      sha256: approved,
      executable: false,
      slots: slots.map((s) => ({ ...s, value: bindings[s.id] })),
    };
  const bound = { ...source, bindings: { ...bindings, ...bind(slots, value.changes) } };
  check(Buffer.byteLength(JSON.stringify(bound)) < requestLimit, "request_limit");
  return bound;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [op, flag, approved, ...extra] = process.argv.slice(2);
    check(
      flag === "--trust-sha256" && typeof approved === "string" && !extra.length,
      "approval_required",
    );
    let size = 0;
    const chunks = [];
    for await (const chunk of process.stdin) {
      size += chunk.length;
      check(size <= requestLimit, "request_limit");
      chunks.push(chunk);
    }
    const result = sourceCommand(op, Buffer.concat(chunks), approved);
    process.stdout.write(Buffer.isBuffer(result) ? result : JSON.stringify(result) + "\n");
  } catch (error) {
    process.exitCode = 2;
    process.stderr.write(
      JSON.stringify({
        error: { code: error instanceof SourceError ? error.code : "source_io", retryable: false },
      }) + "\n",
    );
  }
}
