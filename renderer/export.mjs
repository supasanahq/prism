import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { mkdir, mkdtemp, lstat, link, rm, writeFile, readFile, realpath } from "node:fs/promises";
import { buildEncoderArgs } from "../packages/engine/src/services/chunkEncoder.ts";
import { validateDocument, documentHash } from "../runtime/src/document.mjs";
import { restrictedEnvironment } from "../runtime/src/stage.mjs";
import { RenderError, verifyExecutable } from "./offline.mjs";
import { withComposition, hash } from "./scene.mjs";

async function exists(path) {
  try {
    return await lstat(path);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}
async function encode(stage, doc, output, settings) {
  const { width, height } = output;
  const { numerator: num, denominator: den } = doc.canvas.fps;
  const args = buildEncoderArgs(
    {
      fps: { num, den },
      width,
      height,
      codec: "h264",
      quality: 18,
      useGpu: false,
      softwareEncoderThreads: 4,
      preset: "medium",
    },
    ["-protocol_whitelist", "file", "-framerate", num + "/" + den, "-i", "frame_%06d.png"],
    "output.mp4",
  );
  const options = {
    encoding: "utf8",
    cwd: stage,
    env: restrictedEnvironment(stage),
    timeout: 180000,
    signal: settings.signal,
    maxBuffer: 1024 * 1024,
  };
  try {
    await promisify(execFile)(
      settings.ffmpeg.path,
      ["-nostdin", "-loglevel", "error", ...args],
      options,
    );
    const { stdout } = await promisify(execFile)(
      settings.ffprobe.path,
      [
        "-v",
        "error",
        "-protocol_whitelist",
        "file",
        "-count_frames",
        "-show_entries",
        "stream=codec_name,width,height,avg_frame_rate,nb_read_frames",
        "-of",
        "json",
        "--",
        "output.mp4",
      ],
      options,
    );
    const { streams } = JSON.parse(stdout);
    const stream = streams[0];
    const [a, b] = stream.avg_frame_rate.split("/").map(Number);
    if (
      streams.length !== 1 ||
      stream.codec_name !== "h264" ||
      stream.width !== width ||
      stream.height !== height ||
      a * den !== b * num ||
      Number(stream.nb_read_frames) !== doc.canvas.frames
    )
      throw new RenderError("invalid_encode");
    return stream;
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
  const motion = output.format === "mp4";
  if (!motion && output.format !== "png") throw new RenderError("unsupported_format");
  if (motion && (doc.tracks.length || doc.captions.length))
    throw new RenderError("unsupported_tracks");
  if (motion && (output.width % 2 || output.height % 2))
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
  if (await exists(target)) throw new RenderError("output_exists");
  const stage = await mkdtemp(join(folder, ".prism-"));
  try {
    const poster = doc.posters.find((p) => p.id === output.poster);
    const frames = motion ? doc.canvas.frames : 1;
    const named = new Set(doc.posters.map((p) => p.frame));
    const evidence = [];
    let bytes = 0;
    const { observed } = await withComposition(settings, async ({ capture }) => {
      for (let i = 0; i < frames; i++) {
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
    signal?.throwIfAborted();
    const stream = motion ? await encode(stage, doc, output, settings) : undefined;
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
      bytes: info.size,
      sha256,
      stream,
      preencode: evidence,
      observed,
      execution: "local",
      uploads: false,
      cost_usd: 0,
    };
    signal?.throwIfAborted();
    await link(artifact, target);
    return receipt;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
