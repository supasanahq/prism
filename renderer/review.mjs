import { contrastRatio, requiredContrastRatio } from "../packages/cli/src/commands/contrast-bg.ts";
import { documentHash } from "../runtime/src/document.mjs";
import { withComposition } from "./scene.mjs";
import { captions } from "./captions.mjs";
import { mixAudio } from "./audio.mjs";
import { verifyExecutable } from "./offline.mjs";
import { indices, requireReview, checkAsset } from "./review-media.mjs";

// Measure the pixels below the text on the actual composited background.
// Only trusted text IDs and a freshly captured local PNG enter this callback.
async function contrast(page, ids) {
  const regions = await page.evaluate(
    (ids) =>
      ids.flatMap((id) => {
        const el = window.document.getElementById("layer-" + id);
        if (!el || el.hidden || el.closest("[hidden]")) return [];
        const box = el.firstChild.getBoundingClientRect();
        const style = getComputedStyle(el);
        const color = style.color.match(/[\d.]+/g).map(Number);
        const opacity =
          Number(style.opacity) * Number(getComputedStyle(el.parentElement.parentElement).opacity);
        const info = {
          id,
          x: box.x,
          y: box.y,
          width: box.width,
          height: box.height,
          opacity,
          previous: el.style.visibility,
          size: parseFloat(style.fontSize),
          color,
        };
        el.style.visibility = "hidden";
        return [info];
      }),
    ids,
  );
  if (!regions.length) return [];
  const png = await page.screenshot({ type: "png", omitBackground: true, encoding: "base64" });
  const samples = await page.evaluate(
    async ({ png, regions }) => {
      const image = new Image();
      image.src = "data:image/png;base64," + png;
      await image.decode();
      const canvas = window.document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(image, 0, 0);
      return regions.map((box) => {
        window.document.getElementById("layer-" + box.id).style.visibility = box.previous;
        const colors = [];
        for (let y = 1; y <= 3; y++)
          for (let x = 1; x <= 5; x++) {
            const px = Math.floor(box.x + (x * box.width) / 6),
              py = Math.floor(box.y + (y * box.height) / 4);
            colors.push([...context.getImageData(px, py, 1, 1).data]);
          }
        return colors;
      });
    },
    { png, regions },
  );
  return regions.map((box, i) => {
    const alpha = (box.color[3] ?? 1) * box.opacity;
    const values = samples[i]
      .filter((bg) => bg[3] === 255)
      .map((bg) =>
        contrastRatio(
          box.color.slice(0, 3).map((value, k) => alpha * value + (1 - alpha) * bg[k]),
          bg,
        ),
      );
    const minimum = requiredContrastRatio(box.size >= 24);
    return { layer: box.id, minimum, ratio: values.length === 15 ? Math.min(...values) : null };
  });
}

async function layout(options, params, check) {
  const { document, signal, ffmpeg } = options;
  const output = document.outputs.find((o) => o.id === params.output);
  requireReview(output, "output", "Select a declared project output.");
  const poster = document.posters.find((p) => p.id === output.poster);
  const frames = indices(params.frames ?? [poster?.frame ?? 0], document.canvas.frames);
  const titles = document.scenes.flatMap((s) =>
    s.layers.filter((l) => l.kind === "text").map((l) => l.id),
  );
  let frame;
  try {
    let mix;
    if (document.tracks.length && !poster && output.audio !== "none") {
      await verifyExecutable(ffmpeg, signal, "ffmpeg");
      mix = await mixAudio(options, output);
    }
    const { cues } = captions(document, output, mix?.report);
    for (const cue of cues) {
      const rate = (document.canvas.fps.denominator * 1000) / document.canvas.fps.numerator;
      const window = { start_ms: Math.round(cue.start * rate), end_ms: Math.round(cue.end * rate) };
      const limit = options.duration ?? Math.round(document.canvas.frames * rate);
      check("subtitle_timing", window.end_ms <= limit + 1, window, limit, {
        layer: cue.id,
        tolerance: 1,
      });
    }
    const evidence = await withComposition(
      { ...options, outputId: output.id },
      async ({ capture, page }) => {
        const sampled = [];
        for (const index of frames) {
          frame = index;
          const { sha256 } = await capture(index);
          sampled.push({ frame, sha256 });
          for (const row of await contrast(page, titles)) {
            check(
              "contrast",
              row.ratio !== null && row.ratio >= row.minimum,
              row.ratio,
              row.minimum,
              { layer: row.layer, frame, severity: "warning" },
            );
          }
        }
        return sampled;
      },
    );
    check("font_readiness", true, true, true);
    check("text_fit", true, true, "within 1 CSS pixel");
    check("safe_area", true, output.safe, output.safe, { tolerance: 0.01 });
    return { output: output.id, frames: evidence.result, observed: evidence.observed };
  } catch (error) {
    signal?.throwIfAborted();
    const [code, layer] = String(error.code).split(":");
    if (
      ![
        "invalid_font",
        "text_overflow",
        "unsafe_area",
        "caption_overrun",
        "caption_overflow",
        "speech_overrun",
      ].includes(code)
    )
      throw error;
    check(code, false, error.field ?? code, error.remedy ?? "correct the layer before rendering", {
      frame,
      layer,
    });
    return { output: output.id, frames: [], incomplete: true };
  }
}
export async function inspectMedia(settings, params) {
  requireReview(
    params.asset || params.output,
    "asset",
    "Select a declared asset or layout output.",
  );
  requireReview(
    params.asset || !params.expect,
    "expect",
    "Specify a measured asset for expectations.",
  );
  requireReview(params.output || !params.frames, "frames", "Select an output for layout checks.");
  const checks = [];
  let failures = 0,
    warnings = 0,
    total = 0;
  function check(name, passed, actual, expected, extra = {}) {
    total++;
    const severity = passed ? "pass" : (extra.severity ?? "error");
    if (severity === "error") failures++;
    else if (severity === "warning") warnings++;
    if (checks.length < 256) checks.push({ ...extra, name, passed, actual, expected, severity });
  }
  const asset = params.asset ? await checkAsset(settings, params, check) : undefined;
  const design = params.output
    ? await layout({ ...settings, duration: asset?.measured.duration_ms }, params, check)
    : undefined;
  return {
    version: 1,
    execution: "local",
    uploads: false,
    cost_usd: 0,
    revision: documentHash(settings.document),
    asset,
    design,
    checks,
    total,
    failures,
    warnings,
    truncated: checks.length !== total,
    creative_review: "unassessed",
  };
}
