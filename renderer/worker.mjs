import { readFile } from "node:fs/promises";
import { once } from "node:events";
import { requests, validate, dispatch, localOperation, failure } from "../runtime/src/protocol.mjs";
import { projectOperation } from "../runtime/src/project.mjs";
import { DocumentError } from "../runtime/src/document.mjs";
import { AssetError } from "../runtime/src/stage.mjs";
import { RenderError } from "./offline.mjs";
import { render } from "./export.mjs";

const pins = JSON.parse(await readFile(new URL("./pins.json", import.meta.url), "utf8"));
const tools = {};
for (const [i, name] of ["browser", "ffmpeg", "ffprobe"].entries())
  tools[name] = { path: process.argv[i + 2], sha256: pins[name] };
const corePath = new URL("./core.js", import.meta.url);
const input = { base: "sha256", output: "output ID", replace: "optional existing SHA-256" };
const motionCapabilities = {
  timeline: ["trim", "split", "speed", "sequence", "crossfade", "video"],
  captions: ["WebVTT", "burn", "locale", "voice-sync"],
  animation: ["pan", "zoom", "rotation", "opacity", "text", "svg", "grade", "layout-variants"],
};
const operations = {
  hello: localOperation({ versions: "integer[]" }, "runtime-negotiation"),
  capabilities: localOperation({}, "capability-list"),
  snapshot: {
    ...localOperation(input, "lossless-frame-receipt", true),
    ...motionCapabilities,
    requires_for_footage: ["ffmpeg", "ffprobe"],
    formats: ["png"],
    requires: ["browser"],
  },
  render: {
    ...localOperation(input, "video-receipt", true),
    ...motionCapabilities,
    audio: [
      "source",
      "voice",
      "music",
      "effect",
      "marker",
      "gainDb",
      "fadeIn",
      "fadeOut",
      "duckDb",
      "peakDb",
      "locale",
    ],
    formats: ["mp4", "webm", "gif"],
    streams: {
      mp4: { video: "h264", audio: "aac", alpha: false },
      webm: { video: "vp9", audio: "opus", alpha: true },
      gif: { video: "gif", audio: false, alpha: false },
    },
    requires: ["browser", "ffmpeg", "ffprobe"],
  },
};
const controller = new AbortController();
process.once("SIGTERM", () => controller.abort());
process.once("SIGINT", () => controller.abort());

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
        event.data.component = "renderer";
      }
      await send(event);
    }
    return;
  }
  const { id, protocol, params } = request;
  try {
    const workspace = process.cwd();
    const { document, revision } = await projectOperation(workspace, "project.inspect", {});
    if (revision !== params.base)
      throw new DocumentError(
        "stale_revision",
        "base",
        "Inspect the selected revision before rendering.",
      );
    const target = document.outputs.find((item) => item.id === params.output);
    if (!target || !operations[request.op].formats.includes(target.format))
      throw new DocumentError(
        "unsupported_output",
        "output",
        "Choose a named output compatible with this operation.",
      );
    let last = -1;
    const data = await render({
      ...tools,
      workspace,
      document,
      corePath,
      coreSha256: pins.core,
      outputId: target.id,
      replace: params.replace,
      onEncoderStart: () =>
        process.stdout.write(
          JSON.stringify({ id, protocol, type: "progress", phase: "encoding", percent: 96 }) + "\n",
        ),
      signal: controller.signal,
      onProgress: ({ phase, completed, total }) => {
        const percent = Math.floor((completed * 95) / total);
        if (percent > last) {
          last = percent;
          process.stdout.write(
            JSON.stringify({ id, protocol, type: "progress", phase, percent }) + "\n",
          );
        }
      },
    });
    await send({ id, protocol, type: "progress", phase: "verified", percent: 100 });
    await send({ id, protocol, type: "result", data });
  } catch (error) {
    if (error instanceof DocumentError)
      return send(failure(id, error.code, error.field, error.message, error.remedy));
    const [code, layer] =
      error instanceof RenderError || error instanceof AssetError
        ? error.code.split(":")
        : [controller.signal.aborted ? "cancelled" : "render_failed"];
    await send(
      failure(
        id,
        code,
        error.field ?? (layer ? "layer." + layer : "output"),
        "Prism could not render the selected output.",
        "Check the selected output, local tools and authorized project assets.",
      ),
    );
  }
}

for await (const item of requests(process.stdin)) {
  if ("request" in item) await handle(item.request);
  else await send(item);
  if (controller.signal.aborted) break;
}
