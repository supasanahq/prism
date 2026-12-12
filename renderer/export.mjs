import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import {
  mkdir,
  mkdtemp,
  lstat,
  link,
  rename,
  rm,
  writeFile,
  readFile,
  realpath,
} from "node:fs/promises";
import { buildEncoderArgs } from "../packages/engine/src/services/chunkEncoder.ts";
import { validateDocument, documentHash } from "../runtime/src/document.mjs";
import { restrictedEnvironment } from "../runtime/src/stage.mjs";
import { RenderError, verifyExecutable } from "./offline.mjs";
import { seconds } from "../runtime/src/timeline.mjs";
import { captions } from "./captions.mjs";
import { mixAudio } from "./audio.mjs";
import { withComposition, hash } from "./scene.mjs";

async function exists(path) {
  try {
    return await lstat(path);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}
async function encode(stage, doc, output, settings, audio) {
  const { width, height } = output;
  const { numerator: num, denominator: den } = doc.canvas.fps;
  const { format } = output;
  const webm = format === "webm",
    gif = format === "gif";
  const filename = "output." + format;
  const source = [
    "-protocol_whitelist",
    "file",
    "-framerate",
    num + "/" + den,
    "-i",
    "frame_%06d.png",
  ];
  if (audio)
    source.push(
      "-protocol_whitelist",
      "file",
      "-f",
      "f32le",
      "-ar",
      "48000",
      "-ac",
      "2",
      "-i",
      "mix.f32",
      "-map",
      "0:v:0",
      "-map",
      "1:a:0",
      "-c:a",
      webm ? "libopus" : "aac",
      "-b:a",
      webm ? "128k" : "192k",
    );
  const args = gif
    ? [
        "-xerror",
        ...source,
        "-filter_complex",
        "split[base][colors];[colors]palettegen=stats_mode=single:reserve_transparent=0[p];[base][p]paletteuse=new=1:dither=bayer",
        "-loop",
        "0",
        "-final_delay",
        String(
          Math.round((doc.canvas.frames * 100 * den) / num) -
            Math.round(((doc.canvas.frames - 1) * 100 * den) / num),
        ),
        filename,
      ]
    : buildEncoderArgs(
        {
          fps: { num, den },
          width,
          height,
          codec: webm ? "vp9" : "h264",
          pixelFormat: output.alpha ? "yuva420p" : "yuv420p",
          quality: webm ? 24 : 18,
          useGpu: false,
          softwareEncoderThreads: 4,
          preset: "medium",
          vp9CpuUsed: 4,
        },
        source,
        filename,
      );
  if (audio) {
    const shift = args.indexOf("-avoid_negative_ts");
    if (shift >= 0) args[shift + 1] = "disabled";
  }
  const options = {
    encoding: "utf8",
    cwd: stage,
    env: restrictedEnvironment(stage),
    timeout: 180000,
    signal: settings.signal,
    maxBuffer: 1024 * 1024,
  };
  try {
    const encoding = promisify(execFile)(
      settings.ffmpeg.path,
      ["-nostdin", "-loglevel", "error", ...args],
      { ...options, killSignal: "SIGKILL" },
    );
    const closed = new Promise((resolve) => encoding.child.once("close", resolve));
    try {
      settings.onEncoderStart?.(encoding.child.pid);
      await encoding;
    } finally {
      await closed;
    }
    settings.signal?.throwIfAborted();
    const { stdout } = await promisify(execFile)(
      settings.ffprobe.path,
      [
        "-v",
        "error",
        "-protocol_whitelist",
        "file",
        "-count_frames",
        "-show_entries",
        "stream=codec_name,codec_type,width,height,avg_frame_rate,nb_read_frames,sample_rate,channels,start_time,duration:stream_tags=alpha_mode,ALPHA_MODE:format=duration",
        "-of",
        "json",
        "--",
        filename,
      ],
      options,
    );
    const { streams, format: info } = JSON.parse(stdout);
    const duration = Number(info.duration);
    const stream = streams.find((s) => s.codec_type === "video");
    const sound = streams.find((s) => s.codec_type === "audio");
    const [a, b] = stream.avg_frame_rate.split("/").map(Number);
    if (
      streams.length !== (audio ? 2 : 1) ||
      (audio &&
        (sound?.codec_name !== (webm ? "opus" : "aac") ||
          sound.channels !== 2 ||
          sound.sample_rate !== "48000")) ||
      stream.codec_name !== (gif ? "gif" : webm ? "vp9" : "h264") ||
      (output.alpha && (stream.tags?.alpha_mode ?? stream.tags?.ALPHA_MODE) !== "1") ||
      stream.width !== width ||
      stream.height !== height ||
      (!gif && a * den !== b * num) ||
      !Number.isFinite(duration) ||
      Math.abs(duration - seconds(doc.canvas, doc.canvas.frames)) > Math.max(den / num, 0.025) ||
      Number(stream.nb_read_frames) !== doc.canvas.frames
    )
      throw new RenderError("invalid_encode");
    return { stream, sound, duration };
  } catch (error) {
    settings.signal?.throwIfAborted();
    if (error instanceof RenderError) throw error;
    throw new RenderError("encoding_failed");
  }
}

export async function render(settings) {
  const { workspace, document: doc, outputId, signal, onProgress } = settings;
  validateDocument(doc);
  const output = doc.outputs.find((o) => o.id === outputId);
  if (!output) throw new RenderError("unknown_output");
  const motion = ["mp4", "webm", "gif"].includes(output.format);
  if (output.format === "gif") {
    if (doc.canvas.fps.numerator > 50 * doc.canvas.fps.denominator)
      throw new RenderError("gif_rate");
    if (doc.tracks.length && output.audio !== "none") throw new RenderError("unsupported_audio");
  }
  if (!motion && output.format !== "png") throw new RenderError("unsupported_format");

  if (motion && output.format !== "gif" && (output.width % 2 || output.height % 2))
    throw new RenderError("even_dimensions_required");
  if (motion) {
    await verifyExecutable(settings.ffmpeg, signal, "ffmpeg");
    await verifyExecutable(settings.ffprobe, signal, "ffprobe");
  }
  const revision = documentHash(doc);
  const folder = join(await realpath(workspace), "renders");
  if (!(await exists(folder))) await mkdir(folder, { mode: 0o700 });
  if (!(await lstat(folder)).isDirectory() || (await realpath(folder)) !== folder)
    throw new RenderError("unsafe_output");
  const filename = output.id + "-" + revision + "." + output.format;
  const target = join(folder, filename);
  const { replace } = settings;
  async function checkTarget() {
    const current = await exists(target);
    if (replace === undefined) {
      if (current) throw new RenderError("output_exists");
    } else if (
      typeof replace !== "string" ||
      !/^[a-f0-9]{64}$/.test(replace) ||
      !current?.isFile() ||
      current.nlink !== 1 ||
      current.size > 512 * 1024 * 1024 ||
      hash(await readFile(target)) !== replace
    )
      throw new RenderError("output_changed");
  }
  await checkTarget();
  const stage = await mkdtemp(join(folder, ".prism-"));
  try {
    const audio = motion ? await mixAudio(settings, output) : null;
    const { vtt, cues, burn } = captions(doc, output, audio?.report);
    const sidecar = target + ".vtt";
    const existingVtt = vtt && (await exists(sidecar));
    if (existingVtt) {
      if (replace === undefined) throw new RenderError("output_exists");
      if (
        !existingVtt.isFile() ||
        existingVtt.size !== Buffer.byteLength(vtt) ||
        hash(await readFile(sidecar)) !== hash(vtt)
      )
        throw new RenderError("output_changed");
    }
    if (vtt) await writeFile(join(stage, "output.vtt"), vtt, { flag: "wx", mode: 0o600, signal });
    if (audio)
      await writeFile(join(stage, "mix.f32"), audio.bytes, { flag: "wx", mode: 0o600, signal });
    const poster = doc.posters.find((p) => p.id === output.poster);
    const frames = motion ? doc.canvas.frames : 1;
    const named = new Set(doc.posters.map((p) => p.frame));
    const evidence = [];
    let bytes = 0;
    // Prior compositing can leave a one-level difference on animated text.
    // Start each named frame with the same clean page used by a single snapshot.
    // Keep at most one browser alive and stream directly into the encoder's staging area.
    const starts = motion ? [...new Set([0, ...named])].sort((a, b) => a - b) : [0];
    const observed = { requests: 0, navigations: 0, extraTargets: 0, violations: 0 };
    for (const [index, start] of starts.entries()) {
      signal?.throwIfAborted();
      const until = starts[index + 1] ?? frames;
      const batch = await withComposition(settings, async ({ capture }) => {
        for (let i = start; i < until; i++) {
          signal?.throwIfAborted();
          const frame = motion ? i : poster.frame;
          const shot = await capture(frame);
          if (named.has(frame)) evidence.push({ frame, sha256: shot.sha256, bounds: shot.bounds });
          bytes += shot.png.length;
          if (bytes > 2 ** 31) throw new RenderError("staging_limit");
          const path = join(
            stage,
            motion ? "frame_" + String(i).padStart(6, "0") + ".png" : "output.png",
          );
          await writeFile(path, shot.png, { flag: "wx", mode: 0o600 });
          onProgress?.({ phase: "frames", completed: i + 1, total: frames });
        }
      });
      for (const key of Object.keys(observed)) observed[key] += batch.observed[key];
    }
    signal?.throwIfAborted();
    const { stream, sound, duration } = motion
      ? await encode(stage, doc, output, settings, audio)
      : {};
    const artifact = join(stage, "output." + output.format);
    const info = await lstat(artifact);
    if (info.size > 512 * 1024 * 1024) throw new RenderError("output_limit");
    const sha256 = hash(await readFile(artifact));
    const receipt = {
      revision,
      output: output.id,
      path: "renders/" + filename,
      width: output.width,
      height: output.height,
      frames,
      format: output.format,
      duration_seconds: duration,
      fps: motion ? doc.canvas.fps : undefined,
      alpha: output.format === "png" || !!output.alpha,
      replaced_sha256: replace,
      bytes: info.size,
      sha256,
      stream,
      sound,
      mix: audio?.report,
      captions: cues.length
        ? {
            locale: output.locale,
            count: cues.length,
            burned: burn,
            sidecar: vtt ? { path: "renders/" + filename + ".vtt", sha256: hash(vtt) } : undefined,
          }
        : undefined,
      preencode: evidence,
      observed,
      execution: "local",
      uploads: false,
      cost_usd: 0,
    };
    signal?.throwIfAborted();
    await checkTarget();
    if (vtt && !existingVtt) await link(join(stage, "output.vtt"), sidecar);
    try {
      signal?.throwIfAborted();
      if (replace !== undefined) await rename(artifact, target);
      else await link(artifact, target);
    } catch (error) {
      if (vtt && !existingVtt) await rm(sidecar, { force: true });
      throw error;
    }
    return receipt;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
