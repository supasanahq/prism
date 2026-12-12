import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { open, realpath, lstat } from "node:fs/promises";
import { join } from "node:path";
import { once } from "node:events";
import { documentHash } from "../runtime/src/document.mjs";
import { projectOperation } from "../runtime/src/project.mjs";

function requireValue(ok) {
  if (!ok) throw Error("invalid_review");
}
const valid = (value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const types = { png: "image/png", mp4: "video/mp4", webm: "video/webm" };
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

// Keep an immutable, size-bounded copy. The HTTP handler can access only
// these approved bytes, never the project directory or a user-selected path.
async function bytes(root, folder, name, max) {
  const parent = join(root, folder),
    path = join(parent, name);
  requireValue((await lstat(parent)).isDirectory() && (await realpath(path)) === path);
  const info = await lstat(path);
  requireValue(info.isFile() && info.nlink === 1 && info.size > 0 && info.size <= max);
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    requireValue(
      stat.isFile() &&
        stat.nlink === 1 &&
        stat.dev === info.dev &&
        stat.ino === info.ino &&
        stat.size === info.size,
    );
    const data = Buffer.alloc(stat.size + 1);
    requireValue((await file.read(data, 0, data.length, 0)).bytesRead === stat.size);
    return data.subarray(0, stat.size);
  } finally {
    await file.close();
  }
}

export async function selection(workspace, request) {
  const root = await realpath(workspace);
  requireValue(
    request &&
      Object.keys(request).every((k) => ["base", "output", "sha256", "compare"].includes(k)),
  );
  const { base, output, sha256, compare } = request;
  requireValue(valid(base) && valid(sha256) && typeof output === "string");
  const current = await projectOperation(root, "project.inspect", {});
  requireValue(current.revision === base);
  const items = [];
  for (const entry of [...(compare !== undefined ? [compare] : []), { revision: base, sha256 }]) {
    requireValue(
      entry &&
        Object.keys(entry).length === 2 &&
        valid(entry.revision) &&
        valid(entry.sha256) &&
        !items.some((i) => i.meta.revision === entry.revision),
    );
    const { revision } = entry;
    const doc =
      revision === base
        ? current.document
        : JSON.parse(
            (await bytes(root, "history", revision + ".json", 512 * 1024)).toString("utf8"),
          );
    requireValue(documentHash(doc) === revision && doc.id === current.document.id);
    const variant = doc.outputs.find((o) => o.id === output);
    requireValue(variant && Object.hasOwn(types, variant.format));
    const media = await bytes(
      root,
      "renders",
      output + "-" + revision + "." + variant.format,
      128 * 1024 * 1024,
    );
    requireValue(digest(media) === entry.sha256);
    const { fps, frames } = doc.canvas;
    const still = variant.format === "png";
    const poster = still ? doc.posters.find((p) => p.id === variant.poster)?.frame : undefined;
    requireValue(!still || Number.isInteger(poster));
    const layers = doc.scenes.flatMap((scene) =>
      scene.layers.map(({ id, start, end, kind, locked }) => ({
        id,
        start,
        end,
        kind,
        locked,
        scene: scene.id,
      })),
    );
    const meta = {
      revision,
      sha256: entry.sha256,
      width: variant.width,
      height: variant.height,
      frames,
      fps: fps.numerator / fps.denominator,
      poster,
      still,
      layers,
    };
    if (items.length) {
      const first = items[0].meta;
      requireValue(
        ["width", "height", "frames", "fps", "poster", "still"].every((k) => first[k] === meta[k]),
      );
    }
    items.push({ meta, media, mime: types[variant.format] });
  }
  return { project: current.document.id, output, items };
}

export function feedback(view, notes) {
  requireValue(Array.isArray(notes) && notes.length <= 100);
  const comments = notes.map((note) => {
    requireValue(note && Object.keys(note).length === 4);
    const { revision, frame, layer, comment } = note;
    const take = view.items.find((item) => item.meta.revision === revision)?.meta;
    requireValue(
      take &&
        Number.isInteger(frame) &&
        frame >= 0 &&
        frame < take.frames &&
        (!take.still || frame === take.poster),
    );
    requireValue(
      layer === null ||
        take.layers.some((row) => row.id === layer && row.start <= frame && frame < row.end),
    );
    requireValue(
      typeof comment === "string" &&
        comment.trim().length &&
        comment.length <= 1000 &&
        ![...comment].some((c) => {
          const code = c.charCodeAt(0);
          return code === 127 || (code < 32 && code !== 9 && code !== 10);
        }),
    );
    return {
      revision,
      output_sha256: take.sha256,
      frame,
      at_ms: Math.round((frame * 1000) / take.fps),
      layer,
      comment: comment.trim(),
    };
  });
  return {
    version: 1,
    kind: "prism.feedback",
    project: view.project,
    output: view.output,
    comments,
    actions: [],
    execution: "local",
    uploads: false,
    cost_usd: 0,
  };
}

export async function startReview(view, ui, { ttl = 900000 } = {}) {
  requireValue(Number.isInteger(ttl) && ttl >= 100 && ttl <= 900000);
  const token = randomBytes(32).toString("hex");
  let host,
    origin,
    timer,
    closing = false;
  const expires = Date.now() + ttl;
  let finish;
  const closed = new Promise((resolve) => {
    finish = resolve;
  });
  const server = createServer({ requestTimeout: 10000, headersTimeout: 5000 }, async (req, res) => {
    const send = (status, body = "", type = "text/plain") => {
      res.writeHead(status, {
        "content-type": type,
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
        "x-content-type-options": "nosniff",
        "cross-origin-resource-policy": "same-origin",
        "content-security-policy":
          "default-src 'none'; script-src 'self'; style-src 'self'; media-src blob:; img-src blob: data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      });
      res.end(body);
    };
    const h = req.headers;
    if (
      closing ||
      !host ||
      h.host !== host ||
      (h.origin !== undefined && h.origin !== origin) ||
      (h["sec-fetch-site"] && !["none", "same-origin"].includes(h["sec-fetch-site"])) ||
      Date.now() >= expires
    )
      return send(403);
    if (req.method === "GET" && ui.has(req.url)) {
      const { body, type } = ui.get(req.url);
      return send(200, body, type);
    }
    if (h.authorization !== "Bearer " + token) return send(403);
    if (req.method === "GET" && req.url === "/view")
      return send(
        200,
        JSON.stringify({
          expires,
          project: view.project,
          output: view.output,
          takes: view.items.map((item) => item.meta),
        }),
        "application/json",
      );
    if (req.method === "GET" && /^\/media\/[01]$/.test(req.url)) {
      const item = view.items[Number(req.url.at(-1))];
      return item ? send(200, item.media, item.mime) : send(404);
    }
    if (req.method !== "POST" || !["/finish", "/export"].includes(req.url)) return send(404);
    if (
      h.origin !== origin ||
      h["content-type"] !== "application/json" ||
      !(Number(h["content-length"]) <= 512 * 1024)
    )
      return send(403);
    try {
      const chunks = [];
      for await (const part of req) chunks.push(part);
      const data = feedback(view, JSON.parse(Buffer.concat(chunks).toString("utf8")));
      if (closing || Date.now() >= expires) return send(403);
      if (req.url === "/finish") {
        closing = true;
        res.once("finish", () => close("finished", data));
      }
      send(200, JSON.stringify(data), "application/json");
    } catch {
      if (!res.headersSent) send(400);
    }
  });
  function close(reason = "stopped", data = feedback(view, [])) {
    if (!server.listening) return closed;
    closing = true;
    clearTimeout(timer);
    server.close(() => finish({ reason, feedback: data }));
    server.closeAllConnections();
    return closed;
  }
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  host = "127.0.0.1:" + server.address().port;
  origin = "http://" + host;
  timer = setTimeout(() => close("expired"), ttl);
  return { url: origin + "/#" + token, expires, close, closed };
}
