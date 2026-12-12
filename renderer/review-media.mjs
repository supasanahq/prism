import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { withStagedAssets } from "../runtime/src/stage.mjs";
import { DocumentError } from "../runtime/src/document.mjs";
import { RenderError, verifyExecutable } from "./offline.mjs";
import { inputArgs } from "./video.mjs";

const imageFormats = { png: "png_pipe", jpg: "jpeg_pipe", jpeg: "jpeg_pipe", webp: "webp_pipe" };
const execute = promisify(execFile);
export function requireReview(ok, field, message) {
  if (!ok) throw new DocumentError("invalid_review", field, message);
}
export function fields(value, keys, field) {
  requireReview(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).every((key) => keys.includes(key)),
    field,
    "Supply only documented review fields.",
  );
}
export function indices(list, max) {
  requireReview(
    Array.isArray(list) &&
      list.length > 0 &&
      list.length <= 24 &&
      list.every((n, i) => Number.isInteger(n) && n >= 0 && n < max && (!i || list[i - 1] < n)),
    "frames",
    "Select up to 24 distinct, increasing, zero-based frames inside the source.",
  );
  return list;
}
export async function mediaSession(settings, ids, consume) {
  const { workspace, document, ffmpeg, ffprobe, signal } = settings;
  const assets = [...new Set(ids)].map((id) => {
    const item = document.assets.find((a) => a.id === id);
    requireReview(
      item && /\.(png|jpe?g|webp|wav|mp3|mov|mp4|webm)$/.test(item.path),
      "asset",
      "Select a declared raster, sound or clip.",
    );
    return item;
  });
  await verifyExecutable(ffmpeg, signal, "ffmpeg");
  await verifyExecutable(ffprobe, signal, "ffprobe");
  return withStagedAssets(
    workspace,
    assets,
    async ({ stage, files, env }) => {
      async function run(tool, args, maxBuffer) {
        try {
          return (
            await execute(tool.path, ["-v", "error", ...args], {
              cwd: stage,
              env,
              signal,
              timeout: 60000,
              encoding: "buffer",
              maxBuffer,
              killSignal: "SIGKILL",
            })
          ).stdout;
        } catch {
          signal?.throwIfAborted();
          throw new RenderError("review_decode_failed");
        }
      }
      const items = new Map();
      for (const file of files) {
        const ext = file.filename.split(".").at(-1);
        const still = Object.hasOwn(imageFormats, ext);
        const flags = still
          ? ["-protocol_whitelist", "file", "-f", imageFormats[ext]]
          : inputArgs(file.filename);
        const info = JSON.parse(
          (
            await run(
              ffprobe,
              [
                ...flags,
                "-show_entries",
                "stream=codec_type,codec_name,width,height,avg_frame_rate,sample_rate,channels:format=duration",
                "-of",
                "json",
                "--",
                file.filename,
              ],
              1024 * 1024,
            )
          ).toString(),
        );
        const video = info.streams.filter((s) => s.codec_type === "video"),
          sound = info.streams.filter((s) => s.codec_type === "audio");
        const v = video[0],
          a = sound[0];
        requireReview(
          (v || a) &&
            video.length <= 1 &&
            sound.length <= 1 &&
            info.streams.length === video.length + sound.length,
          "asset",
          "Select one picture stream and at most one audio stream.",
        );
        const duration = still ? undefined : Number(info.format.duration);
        requireReview(
          still || (duration > 0 && duration <= 300),
          "asset",
          "Review at most five minutes per file.",
        );
        const [num, den] = String(v?.avg_frame_rate).split("/").map(Number);
        const fps = v && !still ? num / den : undefined;
        requireReview(
          !v ||
            (v.width > 0 &&
              v.height > 0 &&
              v.width * v.height <= 16777216 &&
              (still || (fps > 0 && fps <= 240))),
          "asset",
          "Use a bounded frame size and valid rate.",
        );
        const measured = {
          format: ext === "jpg" ? "jpeg" : ext,
          width: v?.width,
          height: v?.height,
          aspect: v ? v.width / v.height : undefined,
          video: !!v && !still,
          video_codec: v?.codec_name,
          audio: !!a,
          audio_codec: a?.codec_name,
          channels: a?.channels,
          sample_rate: a ? Number(a.sample_rate) : undefined,
          duration_ms: duration === undefined ? undefined : Math.round(duration * 1000),
          fps,
        };
        const decode = (args, limit) =>
          run(
            ffmpeg,
            [
              "-nostdin",
              ...flags,
              ...(ext === "webm" && v?.codec_name === "vp9" ? ["-c:v", "libvpx-vp9"] : []),
              "-i",
              file.filename,
              ...args,
              "pipe:1",
            ],
            limit,
          );
        let times;
        async function timestamps() {
          if (times) return times;
          requireReview(v, "asset", "Select an image or video.");
          if (still) return [0];
          const pts = JSON.parse(
            (
              await run(
                ffprobe,
                [
                  ...flags,
                  "-select_streams",
                  "v:0",
                  "-show_entries",
                  "packet=pts_time,flags",
                  "-of",
                  "json",
                  "--",
                  file.filename,
                ],
                16 * 1024 * 1024,
              )
            ).toString(),
          ).packets;
          const sorted = pts
            .filter((p) => !p.flags?.includes("D"))
            .map((p) => Number(p.pts_time))
            .sort((x, y) => x - y);
          requireReview(
            sorted.length > 0 &&
              sorted.length <= 72000 &&
              sorted.every((p, i) => Number.isFinite(p) && (!i || p > sorted[i - 1])),
            "asset",
            "Use distinct presentation timestamps.",
          );
          times = sorted.map((time) => time - sorted[0]);
          return times;
        }
        async function picture(frame) {
          const pts = await timestamps();
          indices([frame], pts.length);
          const size = v.width * v.height * 4;
          const pixels = await decode(
            [
              "-map",
              "0:v:0",
              "-vf",
              "select=eq(n\\," + frame + ")",
              "-frames:v",
              "1",
              "-fps_mode",
              "passthrough",
              "-pix_fmt",
              "rgba",
              "-f",
              "rawvideo",
            ],
            size + 1024,
          );
          if (pixels.length !== size) throw new RenderError("review_frame_missing");
          return {
            pixels,
            frame,
            at_ms: Math.round(pts[frame] * 1000),
            width: v.width,
            height: v.height,
          };
        }
        async function audio() {
          const data = await decode(
            [
              "-map",
              "0:a:0",
              "-vn",
              "-sn",
              "-ar",
              "48000",
              "-ac",
              a.channels === 1 ? "1" : "2",
              "-c:a",
              "pcm_f32le",
              "-f",
              "f32le",
            ],
            48000 * 8 * 300,
          );
          if (!data.length || data.length % 4) throw new RenderError("invalid_audio");
          return {
            samples: new Float32Array(data.buffer, data.byteOffset, data.length / 4),
            channels: a.channels === 1 ? 1 : 2,
          };
        }
        items.set(file.id, { measured, picture, audio, timestamps, sha256: file.sha256 });
      }
      return consume(...ids.map((id) => items.get(id)));
    },
    { signal },
  );
}

function levels({ samples, channels }, ranges, check) {
  const stride = 48 * channels;
  const length = Math.floor(samples.length / stride);
  let peak = 0,
    count = 0,
    first;
  for (let i = 0; i < samples.length; i++) {
    const level = Math.abs(samples[i]);
    if (!Number.isFinite(level)) throw new RenderError("invalid_audio");
    peak = Math.max(peak, level);
    if (level >= 0.9999) {
      count++;
      first ??= Math.floor(i / stride);
    }
  }
  check(
    "clipping",
    count === 0,
    { full_scale_samples: count, peak, first_ms: first },
    "peak below 0.9999",
    { severity: "warning" },
  );
  for (const window of ranges) {
    let start;
    const silent = [];
    for (let ms = window.start_ms; ms < window.end_ms; ms += 100) {
      const end = Math.min(ms + 100, window.end_ms),
        limit = Math.min(end, length) * stride;
      let sum = 0;
      for (let i = ms * stride; i < limit; i++) sum += samples[i] * samples[i];
      const quiet = sum / ((end - ms) * stride) < 1e-5;
      if (quiet) start ??= ms;
      if (start !== undefined && (!quiet || end === window.end_ms)) {
        const until = quiet ? end : ms;
        if (until - start >= Math.min(300, window.end_ms - window.start_ms))
          silent.push({ start_ms: start, end_ms: until });
        start = undefined;
      }
    }
    check(
      "audibility",
      !silent.length && window.end_ms <= length + 1,
      { silent: silent.slice(0, 12), duration_ms: length },
      "no sustained silence below -50 dBFS RMS",
      { window },
    );
  }
}

export async function checkAsset(settings, params, check) {
  const expected = params.expect ?? {};
  fields(
    expected,
    [
      "width",
      "height",
      "format",
      "aspect",
      "fps",
      "duration_ms",
      "audio",
      "video",
      "transparent",
      "speech",
    ],
    "expect",
  );
  const speech = expected.speech ?? [];
  requireReview(
    Array.isArray(speech) && speech.length <= 32,
    "speech",
    "Select up to 32 intervals in milliseconds.",
  );
  for (const r of speech) {
    fields(r, ["start_ms", "end_ms"], "speech");
    requireReview(
      Number.isInteger(r.start_ms) &&
        r.start_ms >= 0 &&
        Number.isInteger(r.end_ms) &&
        r.end_ms <= 300000 &&
        r.end_ms > r.start_ms,
      "speech",
      "Use ordered positive intervals up to five minutes.",
    );
  }
  return mediaSession(settings, [params.asset], async (source) => {
    const { measured } = source;
    if (measured.width && (!measured.video || expected.transparent !== undefined)) {
      let visible = false;
      if (measured.width) {
        const { pixels } = await source.picture(0);
        for (let i = 3; i < pixels.length; i += 4)
          if (pixels[i] !== 255) {
            visible = true;
            break;
          }
      }
      measured.transparent = visible;
    }
    for (const [field, want] of Object.entries(expected)) {
      if (field === "speech") continue;
      requireReview(
        ["audio", "video", "transparent"].includes(field)
          ? typeof want === "boolean"
          : field === "format"
            ? typeof want === "string" && /^[a-z0-9]{2,5}$/.test(want)
            : Number.isFinite(want) && want > 0,
        field,
        "Supply a valid expected value.",
      );
      const tolerance = { aspect: 0.001, fps: 0.01, duration_ms: 25 }[field] ?? 0;
      const actual = measured[field];
      check(
        field,
        tolerance ? Math.abs(want - actual) <= tolerance : want === actual,
        actual ?? null,
        want,
        { tolerance },
      );
    }
    if (measured.audio) levels(await source.audio(), speech, check);
    else if (speech.length) check("audibility", false, null, "audio stream required");
    return { asset: params.asset, sha256: source.sha256, measured };
  });
}
