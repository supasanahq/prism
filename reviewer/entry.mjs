import { readFile } from "node:fs/promises";
import { selection, startReview } from "./server.mjs";

try {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 4096) throw Error("invalid_request");
    chunks.push(chunk);
  }
  const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const view = await selection(process.cwd(), input);
  const ui = new Map();
  for (const [url, name, type] of [
    ["/", "review.html", "text/html; charset=utf-8"],
    ["/app.js", "review.js", "text/javascript"],
    ["/style.css", "review.css", "text/css"],
  ])
    ui.set(url, { type, body: await readFile(new URL(name, import.meta.url)) });
  const session = await startReview(view, ui);
  process.once("SIGTERM", () => session.close());
  process.once("SIGINT", () => session.close());
  process.stdout.write(
    JSON.stringify({
      version: 1,
      status: "ready",
      url: session.url,
      expires: session.expires,
      execution: "local",
      cost_usd: 0,
      uploads: false,
    }) + "\n",
  );
  const result = await session.closed;
  process.stdout.write(JSON.stringify({ version: 1, status: "closed", ...result }) + "\n");
} catch {
  process.stdout.write(
    JSON.stringify({
      version: 1,
      status: "error",
      code: "review_unavailable",
      remedy: "Verify revision, matching output settings and render digests.",
    }) + "\n",
  );
  process.exitCode = 1;
}
