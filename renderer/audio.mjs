import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { withStagedAssets } from "../runtime/src/stage.mjs";
import { seconds } from "../runtime/src/timeline.mjs";
import { DocumentError } from "../runtime/src/document.mjs";
import { inputArgs } from "./video.mjs";

export const rate = 48000;
const maxSeconds = 300;
const gain = (db) => 10 ** (db / 20);
const db = (level) => (level === 0 ? null : 20 * Math.log10(level));
const sample = (canvas, frame) => Math.round(seconds(canvas, frame) * rate);
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const fail = (code, field, remedy) => {
  throw new DocumentError(code, field, remedy);
};

async function decode(file, context, ffmpeg, signal, track) {
  let raw;
  try {
    const { stdout } = await promisify(execFile)(
      ffmpeg.path,
      [
        "-nostdin",
        "-v",
        "error",
        ...inputArgs(file.filename),
        "-i",
        file.filename,
        "-map",
        "0:a:0",
        "-vn",
        "-sn",
        "-ar",
        String(rate),
        "-ac",
        "2",
        "-c:a",
        "pcm_f32le",
        "-f",
        "f32le",
        "pipe:1",
      ],
      {
        cwd: context.stage,
        env: context.env,
        timeout: 60000,
        signal,
        encoding: "buffer",
        maxBuffer: rate * 8 * maxSeconds,
      },
    );
    raw = stdout;
  } catch {
    signal?.throwIfAborted();
    fail(
      "invalid_audio",
      "track." + track.id,
      "Provide a decodable audio stream of at most five minutes.",
    );
  }
  if (!raw.length || raw.length % 8)
    fail("invalid_audio", "track." + track.id, "Use nonempty audio.");
  // This candidate runs only on little-endian macOS arm64.
  return new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
}

export function selectTracks(doc, output) {
  if (output.audio === "none") return [];
  const selected = doc.tracks.filter((t) => !t.locale || t.locale === output.locale);
  if (doc.tracks.some((t) => t.locale) && !output.locale)
    fail("missing_locale", "output." + output.id, "Select an output locale for localized tracks.");
  if (
    doc.tracks.some((t) => t.role === "voice" && t.locale) &&
    !selected.some((t) => t.role === "voice" && t.locale === output.locale)
  )
    fail(
      "missing_voice",
      "output." + output.id,
      "Add the matching voice or select a supported locale.",
    );
  if (output.audio === "required" && !selected.length)
    fail(
      "missing_audio",
      "output." + output.id,
      "Add audio or change the output audio requirement.",
    );
  return selected;
}

function addTrack({ canvas, track, pcm, bed, foreground, speech }) {
  const at = (f) => sample(canvas, f);
  const start = at(track.start),
    end = at(track.end),
    trim = at(track.trim ?? 0);
  const available = pcm.length / 2 - trim,
    span = end - start;
  if (available <= 0)
    fail("empty_audio", "track." + track.id + ".trim", "Move the trim inside the source.");
  if (track.role === "voice" && available > span) {
    const over = available - span;
    fail(
      "speech_overrun",
      "track." + track.id + ".end",
      "Speech exceeds the interval by " +
        over +
        " samples at 48000 Hz (" +
        (over / rate).toFixed(6) +
        " s). Extend by at least " +
        Math.ceil((over * canvas.fps.numerator) / (rate * canvas.fps.denominator)) +
        " frames or select shorter speech.",
    );
  }
  const length = Math.min(available, span),
    fadeIn = at(track.fadeIn ?? 0),
    fadeOut = at(track.fadeOut ?? 0);
  if (fadeIn + fadeOut > length + 1)
    fail("invalid_fade", "track." + track.id, "Shorten fades to fit the decoded audio.");
  const level = gain(track.gainDb);
  const dest = track.role === "music" ? bed : foreground;
  let sum = 0;
  for (let i = 0; i < length; i++) {
    const envelope =
      level * Math.min(1, fadeIn ? i / fadeIn : 1, fadeOut ? (length - 1 - i) / fadeOut : 1);
    for (let c = 0; c < 2; c++) {
      const v = pcm[2 * (trim + i) + c] * envelope;
      if (!Number.isFinite(v))
        fail("invalid_audio", "track." + track.id, "Provide finite audio samples.");
      dest[2 * (start + i) + c] += v;
      sum += v * v;
      if (track.role === "voice" && Math.abs(v) > 0.003) speech[start + i] = 1;
    }
  }
  return {
    id: track.id,
    role: track.role,
    start_sample: start,
    end_sample: start + length,
    source_samples: available,
    trim_samples: trim,
    gain_db: track.gainDb,
    rms_db: db(Math.sqrt(sum / (length * 2))),
  };
}

function finish(foreground, bed, speech, mix) {
  const floor = gain(mix.duckDb ?? 0);
  const attack = 1 / Math.max(1, ((mix.attackMs ?? 15) * rate) / 1000);
  const release = 1 / Math.max(1, ((mix.releaseMs ?? 180) * rate) / 1000);
  let activity = 0,
    hold = 0,
    peak = 0,
    energy = 0,
    ducked = 0;
  for (let i = 0; i < speech.length; i++) {
    if (speech[i]) hold = rate / 20;
    activity = hold > 0 ? Math.min(1, activity + attack) : Math.max(0, activity - release);
    if (hold > 0) hold--;
    const duck = 1 - activity * (1 - floor);
    if (duck < 1) ducked++;
    for (let c = 0; c < 2; c++) {
      const index = 2 * i + c;
      const value = foreground[index] + bed[index] * duck;
      foreground[index] = value;
      peak = Math.max(peak, Math.abs(value));
      energy += value * value;
    }
  }
  const factor = peak && mix.peakDb !== undefined ? gain(mix.peakDb) / peak : 1;
  if (!Number.isFinite(peak) || peak * factor > 1.000001)
    fail(
      "audio_clipping",
      "mix",
      "Reduce gain or select a peak normalization target below 0 dBFS.",
    );
  if (factor !== 1) for (let i = 0; i < foreground.length; i++) foreground[i] *= factor;
  const bytes = Buffer.from(foreground.buffer);
  return {
    bytes,
    report: {
      sample_rate: rate,
      channels: 2,
      samples: speech.length,
      peak_db: db(peak * factor),
      rms_db: db(Math.sqrt(energy / foreground.length) * factor),
      normalization_db: db(factor),
      ducked_samples: ducked,
      sha256: sha(bytes),
    },
  };
}

export async function mixAudio({ workspace, document: doc, ffmpeg, signal }, output) {
  const tracks = selectTracks(doc, output);
  if (!tracks.length) return null;
  const samples = sample(doc.canvas, doc.canvas.frames);
  if (samples > rate * maxSeconds)
    fail("audio_limit", "canvas.frames", "Use at most five minutes of mixed audio per export.");
  const assets = doc.assets.filter((a) => tracks.some((t) => t.asset === a.id));
  return withStagedAssets(
    workspace,
    assets,
    async (context) => {
      const foreground = new Float32Array(samples * 2),
        bed = new Float32Array(samples * 2),
        speech = new Uint8Array(samples);
      const reports = [];
      for (const track of tracks) {
        signal?.throwIfAborted();
        const file = context.files.find((f) => f.id === track.asset);
        const pcm = await decode(file, context, ffmpeg, signal, track);
        const stats = addTrack({ canvas: doc.canvas, track, pcm, foreground, bed, speech });
        reports.push({ ...stats, source_sha256: file.sha256, marker: track.marker });
      }
      const { bytes, report } = finish(foreground, bed, speech, output.mix ?? {});
      return { bytes, report: { ...report, tracks: reports } };
    },
    { signal },
  );
}
