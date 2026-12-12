import { mkdirSync, writeFileSync, mkdtempSync, readFileSync, rmSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { initialDocument } from "../runtime/src/document.mjs";
import { encodeWav } from "../packages/cli/src/whisper/wav.test-helpers.ts";
import { hash } from "./scene.mjs";

export function soundFixture(t) {
  const workspace = mkdtempSync(join(tmpdir(), "prism-mix-"));
  t.after(() => rmSync(workspace, { force: true, recursive: true }));
  mkdirSync(join(workspace, "assets"));
  const doc = initialDocument();
  Object.assign(doc.canvas, { width: 320, height: 180, frames: 30 });
  doc.slots = [];
  doc.scenes[0].end = 30;
  doc.scenes[0].layers = [
    {
      id: "plate",
      kind: "rect",
      start: 0,
      end: 30,
      locked: false,
      box: { x: 0, y: 0, width: 320, height: 180 },
      fill: "#442233",
    },
  ];
  doc.posters = [{ id: "pose", frame: 12 }];
  doc.outputs = [
    {
      id: "spot",
      format: "mp4",
      width: 320,
      height: 180,
      safe: 0.05,
      locale: "en",
      audio: "required",
      mix: { duckDb: -12, attackMs: 5, releaseMs: 30 },
    },
  ];
  const tool = (name) => ({
    path: realpathSync(process.env["PRISM_" + name]),
    sha256: process.env["PRISM_" + name + "_SHA256"],
  });
  const options = {
    workspace,
    document: doc,
    outputId: "spot",
    coreSha256: process.env.PRISM_CORE_SHA256,
    browser: tool("TEST_BROWSER"),
    ffmpeg: tool("FFMPEG"),
    ffprobe: tool("FFPROBE"),
  };
  function asset(id, ext, bytes) {
    const path = "assets/" + id + "." + ext;
    writeFileSync(join(workspace, path), bytes);
    doc.assets.push({ id, path, sha256: hash(bytes), rights: "local-only", redistribute: false });
    return id;
  }
  function tone(id, frames, hz) {
    return asset(
      id,
      "wav",
      encodeWav(
        Float32Array.from(
          { length: 1600 * frames },
          (_, i) => 0.4 * Math.sin((2 * Math.PI * hz * i) / 48000),
        ),
        48000,
      ),
    );
  }
  const font = () =>
    asset(
      "face",
      "woff2",
      readFileSync(new URL("../registry/components/caret-swap/Geist-Latin.woff2", import.meta.url)),
    );
  doc.markers = [{ id: "entrance", frame: 9 }];
  doc.tracks = [
    {
      id: "bed",
      asset: tone("music", 33, 200),
      start: 0,
      end: 30,
      role: "music",
      gainDb: -6,
      fadeIn: 2,
      fadeOut: 2,
      trim: 3,
    },
    {
      id: "narration",
      asset: tone("spoken", 12, 800),
      start: 9,
      end: 21,
      role: "voice",
      gainDb: -3,
      marker: "entrance",
      locale: "en",
    },
    {
      id: "replacement",
      asset: tone("dub", 10, 600),
      start: 9,
      end: 21,
      role: "voice",
      gainDb: -3,
      marker: "entrance",
      locale: "fr",
    },
    {
      id: "overrun",
      asset: tone("long", 15, 500),
      start: 9,
      end: 21,
      role: "voice",
      gainDb: -3,
      marker: "entrance",
      locale: "de",
    },
  ];
  return { workspace, doc, options, font, output: doc.outputs[0] };
}
