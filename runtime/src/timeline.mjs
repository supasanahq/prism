import { DocumentError, validateDocument } from "./document.mjs";

export const seconds = (canvas, frames) => (frames * canvas.fps.denominator) / canvas.fps.numerator;
export const sourceFrame = (layer, frame) =>
  (layer.trim ?? 0) + (frame - layer.start) * (layer.speed ?? 1);

export function timeline(doc) {
  const { frames, fps } = doc.canvas;
  return {
    frames,
    fps,
    duration_seconds: seconds(doc.canvas, frames),
    scenes: doc.scenes.map((s) => ({
      id: s.id,
      start: s.start,
      end: s.end,
      overlap: s.transition?.frames ?? 0,
    })),
    clips: doc.scenes.flatMap((s) =>
      s.layers
        .filter((l) => l.kind === "video")
        .map((l) => ({
          id: l.id,
          asset: l.asset,
          start: l.start,
          end: l.end,
          speed: l.speed ?? 1,
          source_start: sourceFrame(l, l.start),
          source_end: sourceFrame(l, l.end),
        })),
    ),
  };
}

// Split a single source span at the first frame of the right-hand clip.
// A fractional in-point keeps slow motion continuous across the cut.
export function split(doc, { layer, frame, right }) {
  const next = structuredClone(doc);
  const scene = next.scenes.find((s) => s.layers.some((l) => l.id === layer));
  const index = scene?.layers.findIndex((l) => l.id === layer);
  const clip = scene?.layers[index];
  if (clip?.kind !== "video")
    throw new DocumentError("invalid_clip", "layer", "Select a video layer.");
  if (clip.locked) throw new DocumentError("locked_layer", "layer", "Select an unlocked clip.");
  if (clip.keys?.length)
    throw new DocumentError(
      "animated_split",
      "layer",
      "Split the clip before adding keyframes to each section.",
    );
  if (!Number.isSafeInteger(frame) || frame <= clip.start || frame >= clip.end)
    throw new DocumentError(
      "invalid_interval",
      "frame",
      "Select a frame strictly inside this clip.",
    );
  const second = {
    ...structuredClone(clip),
    start: frame,
    trim: sourceFrame(clip, frame),
    id: right,
  };
  clip.end = frame;
  scene.layers.splice(index + 1, 0, second);
  return validateDocument(next);
}
