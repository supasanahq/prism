import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { seconds, sourceFrame } from "../runtime/src/timeline.mjs";
import { RenderError, verifyExecutable } from "./offline.mjs";

const execute = promisify(execFile);
const maxPng = 64 * 1024 * 1024;
export function inputArgs(filename) {
  const ext = filename.split(".").at(-1);
  const format = { mp4: "mov", mov: "mov", webm: "matroska", wav: "wav", mp3: "mp3" }[ext];
  if (!format) throw new RenderError("unsupported_input");
  return [
    "-protocol_whitelist",
    "file",
    "-f",
    format,
    ...(format === "mov" ? ["-enable_drefs", "0", "-use_absolute_path", "0"] : []),
  ];
}

// Index presentation timestamps rather than assuming input FPS equals project FPS.
// Read packet headers only. A single poster needs one decoded picture per visible clip.
async function index(context, filename, ffprobe, signal) {
  const { stdout } = await execute(
    ffprobe.path,
    [
      "-v",
      "error",
      ...inputArgs(filename),
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=codec_name,width,height,duration,avg_frame_rate:packet=pts_time,duration_time,flags",
      "-of",
      "json",
      "--",
      filename,
    ],
    {
      cwd: context.stage,
      env: context.env,
      timeout: 60000,
      signal,
      encoding: "utf8",
      maxBuffer: 24 * 1024 * 1024,
    },
  );
  const { streams, packets } = JSON.parse(stdout);
  const stream = streams?.[0];
  if (!stream || !packets?.length) throw new RenderError("missing_video");
  if (
    stream.width * stream.height > 16777216 ||
    stream.width < 1 ||
    stream.height < 1 ||
    packets.length > 216000
  )
    throw new RenderError("video_limit");
  const timestamps = packets
    .filter((p) => !p.flags?.includes("D"))
    .map((p) => ({ time: Number(p.pts_time), duration: Number(p.duration_time) }))
    .sort((a, b) => a.time - b.time);
  if (!timestamps.length || timestamps.some((p) => !Number.isFinite(p.time)))
    throw new RenderError("invalid_timestamps");
  const origin = timestamps[0].time;
  const times = timestamps.map((p) => p.time - origin);
  const [num, den] = stream.avg_frame_rate.split("/").map(Number);
  const duration = times.at(-1) + (timestamps.at(-1).duration || den / num);
  if (!Number.isFinite(duration) || duration <= 0) throw new RenderError("invalid_duration");
  return { times, duration, filename };
}

export function atTime(times, time) {
  let lo = 0,
    hi = times.length;
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (times[mid] <= time + 0.000001) lo = mid;
    else hi = mid;
  }
  return lo;
}

export async function videoFrames(context, canvas, layers, { ffmpeg, ffprobe, signal }) {
  const videos = layers.filter((l) => l.kind === "video");
  if (!videos.length) return async () => ({});
  await verifyExecutable(ffmpeg, signal, "ffmpeg");
  await verifyExecutable(ffprobe, signal, "ffprobe");
  const sources = new Map();
  for (const layer of videos) {
    let source = sources.get(layer.asset);
    if (!source) {
      const file = context.files.find((f) => f.id === layer.asset);
      try {
        source = await index(context, file.filename, ffprobe, signal);
      } catch (e) {
        signal?.throwIfAborted();
        throw new RenderError(
          (e instanceof RenderError ? e.code : "invalid_video") + ":" + layer.id,
        );
      }
      sources.set(layer.asset, source);
    }
    const end = seconds(canvas, sourceFrame(layer, layer.end));
    if (end > source.duration + 0.001) throw new RenderError("short_video:" + layer.id);
  }
  let last;
  return async (frame) => {
    const images = {};
    for (const layer of videos) {
      if (frame < layer.start || frame >= layer.end) continue;
      const { times, filename } = sources.get(layer.asset);
      const n = atTime(times, seconds(canvas, sourceFrame(layer, frame)));
      const key = layer.asset + ":" + n;
      if (last?.key !== key) {
        // Seek a fraction before the selected PTS to avoid rounding into the next frame.
        const position = Math.max(0, times[n] - 0.000002).toFixed(6);
        try {
          const { stdout } = await execute(
            ffmpeg.path,
            [
              "-nostdin",
              "-v",
              "error",
              ...inputArgs(filename),
              "-ss",
              position,
              "-i",
              filename,
              "-map",
              "0:v:0",
              "-frames:v",
              "1",
              "-fps_mode",
              "passthrough",
              "-c:v",
              "png",
              "-f",
              "image2pipe",
              "pipe:1",
            ],
            {
              cwd: context.stage,
              env: context.env,
              timeout: 30000,
              signal,
              encoding: "buffer",
              maxBuffer: maxPng,
            },
          );
          if (stdout.toString("hex", 0, 8) !== "89504e470d0a1a0a")
            throw new RenderError("invalid_frame");
          last = { key, url: "data:image/png;base64," + stdout.toString("base64") };
        } catch {
          signal?.throwIfAborted();
          throw new RenderError("video_decode_failed:" + layer.id);
        }
      }
      images[layer.id] = last.url;
    }
    return images;
  };
}
