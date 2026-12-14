import { createHash } from "node:crypto";
import schema from "../contracts/prism.schema.json" with { type: "json" };
import example from "../contracts/example.prism.json" with { type: "json" };

export class DocumentError extends Error {
  constructor(code, field, remedy) {
    super("Prism project validation failed.");
    this.code = code;
    this.field = field;
    this.remedy = remedy;
  }
}
function requireField(value, code, field, remedy) {
  if (!value) throw new DocumentError(code, field, remedy);
}
const isObject = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const patterns = new Map();

// Interpret the closed subset used by the bundled schema only. No user schema,
// remote reference resolution, inherited keys, type coercion or code generation.
function shape(rule, value, path) {
  const valid = (ok) =>
    requireField(
      ok,
      "invalid_field",
      path,
      "Check this value against the Prism v1 document schema.",
    );
  if (rule.$ref) return shape(schema.$defs[rule.$ref.slice(8)], value, path);
  if (rule.enum) return valid(rule.enum.includes(value));
  if (Object.hasOwn(rule, "const")) return valid(rule.const === value);
  switch (rule.type) {
    case "object":
      valid(isObject(value));
      for (const field of rule.required)
        requireField(
          Object.hasOwn(value, field),
          "missing_field",
          path + "." + field,
          "Supply the required field.",
        );
      for (const key of Object.keys(value)) {
        requireField(
          Object.hasOwn(rule.properties, key),
          "unknown_field",
          path,
          "Remove unsupported fields.",
        );
        shape(rule.properties[key], value[key], path + "." + key);
      }
      break;
    case "array":
      valid(Array.isArray(value) && value.length >= rule.minItems && value.length <= rule.maxItems);
      for (const [i, item] of value.entries()) shape(rule.items, item, path + "[" + i + "]");
      break;
    case "boolean":
      valid(typeof value === "boolean");
      break;
    case "string":
      valid(
        typeof value === "string" &&
          value.length <= rule.maxLength * 2 &&
          value.length >= rule.minLength &&
          [...value].length <= rule.maxLength &&
          !value.includes("\0"),
      );
      if (rule.pattern) {
        if (!patterns.has(rule.pattern)) patterns.set(rule.pattern, new RegExp(rule.pattern, "u"));
        valid(patterns.get(rule.pattern).test(value));
      }
      break;
    case "integer":
    case "number":
      valid(
        Number.isFinite(value) &&
          (rule.type === "number" || Number.isSafeInteger(value)) &&
          value >= rule.minimum &&
          value <= rule.maximum,
      );
      break;
    default:
      throw new Error("Unsupported bundled schema rule");
  }
}

function time(item, path, min, max) {
  requireField(
    item.start >= min && item.start < item.end && item.end <= max,
    "invalid_interval",
    path,
    "Use a nonempty frame interval within [" + min + ", " + max + ").",
  );
}

function validateKeys(layer, keys, path, camera) {
  const last = new Map();
  for (const [k, key] of (keys ?? []).entries()) {
    requireField(
      (!camera || key.property !== "opacity") &&
        key.frame >= layer.start &&
        key.frame < layer.end &&
        key.frame > (last.get(key.property) ?? -1) &&
        (key.property !== "opacity" || (key.value >= 0 && key.value <= 1)) &&
        (key.property !== "scale" || (key.value >= 0.01 && key.value <= 32)),
      "invalid_keyframe",
      path + "[" + k + "]",
      "Keep each property ordered inside its layer and use a valid range.",
    );
    last.set(key.property, key.frame);
  }
}

export function validateDocument(doc) {
  requireField(
    doc?.version === 1,
    "unsupported_document",
    "$.version",
    "Use Prism schema version 1.",
  );
  shape(schema, doc, "$");
  const { frames, fps } = doc.canvas;
  requireField(
    fps.numerator >= fps.denominator && fps.numerator <= 120 * fps.denominator,
    "invalid_fps",
    "$.canvas.fps",
    "Use a frame rate from 1 to 120 fps.",
  );
  const ids = new Map();
  function register(item, path) {
    requireField(
      !ids.has(item.id),
      "duplicate_id",
      path + ".id",
      "Use a different ID. First occurrence at " + ids.get(item.id) + ".",
    );
    ids.set(item.id, path);
  }
  for (const name of ["assets", "slots", "scenes", "tracks", "captions", "posters", "outputs"]) {
    doc[name].forEach((item, i) => register(item, "$." + name + "[" + i + "]"));
  }
  for (const [i, marker] of (doc.markers ?? []).entries()) {
    const path = "$.markers[" + i + "]";
    register(marker, path);
    requireField(
      marker.frame < frames,
      "invalid_marker",
      path,
      "Place the marker inside the timeline.",
    );
  }
  const sources = new Map(),
    layers = new Map(),
    paths = new Set();
  for (const [i, asset] of doc.assets.entries()) {
    const path = "$.assets[" + i + "]";
    requireField(
      !/^assets\/(con|prn|aux|nul|com\d|lpt\d)\./i.test(asset.path) &&
        !paths.has(asset.path.toLowerCase()),
      "unsafe_path",
      path + ".path",
      "Use a unique portable asset path.",
    );
    requireField(
      !((asset.rights === "revoked" || asset.rights === "local-only") && asset.redistribute),
      "invalid_rights",
      path + ".redistribute",
      "Disable redistribution for restricted material.",
    );
    paths.add(asset.path.toLowerCase());
    sources.set(asset.id, asset);
  }
  function reference(id, pattern, path) {
    const source = sources.get(id);
    requireField(
      source && pattern.test(source.path),
      "missing_reference",
      path,
      "Declare an asset of the required media type.",
    );
    requireField(
      source.rights !== "revoked",
      "rights_revoked",
      path,
      "Choose a currently authorized asset.",
    );
  }
  // Recipes are inert data. Only an explicit new worker request may replay one.
  // Resolve against earlier, immutable assets so a project cannot introduce cycles.
  const priorAssets = new Map();
  for (const [i, asset] of doc.assets.entries()) {
    const edit = asset.still;
    if (edit) {
      const field = "$.assets[" + i + "].still";
      const requireEdit = (ok) =>
        requireField(
          ok,
          "invalid_still",
          field,
          "Bind the recipe to the original raster and its verified, ordered inputs.",
        );
      requireEdit(asset.path.endsWith(".png") && asset.width && asset.height);
      requireEdit(!edit.accepted || edit.action === "select");
      let recipe;
      try {
        recipe = JSON.parse(edit.recipe);
      } catch {
        requireEdit(false);
      }
      requireEdit(
        isObject(recipe) && recipe.action === edit.action && recipe.asset === edit.source,
      );
      requireEdit(!Object.hasOwn(recipe, "base") && !Object.hasOwn(recipe, "save"));
      const inputs = new Set([recipe.mask, recipe.other, recipe.candidate, recipe.lock]);
      if (recipe.action === "adjust") {
        requireEdit(Array.isArray(recipe.stack) && recipe.stack.length <= 32);
        for (const step of recipe.stack) {
          requireEdit(isObject(step));
          inputs.add(step.mask);
        }
      }
      inputs.delete(undefined);
      requireEdit(inputs.size === edit.dependencies.length);
      for (const input of edit.dependencies) requireEdit(inputs.delete(input.id));
      for (const input of [{ id: edit.source, sha256: edit.source_sha256 }, ...edit.dependencies]) {
        const dependency = priorAssets.get(input.id);
        requireEdit(dependency?.sha256 === input.sha256);
        reference(input.id, /\.(png|jpe?g|webp)$/, field);
        requireEdit(dependency.rights !== "local-only" || asset.rights === "local-only");
        requireEdit(!asset.redistribute || dependency.redistribute);
      }
    }
    priorAssets.set(asset.id, asset);
  }
  for (const [i, poster] of doc.posters.entries())
    requireField(
      poster.frame < frames,
      "invalid_poster",
      "$.posters[" + i + "].frame",
      "Select a frame from 0 to " + (frames - 1) + ".",
    );
  for (const [i, output] of doc.outputs.entries()) {
    const path = "$.outputs[" + i + "]";
    const still = ["png", "jpeg", "webp"].includes(output.format);
    if (output.alpha)
      requireField(
        ["webm", "png", "webp"].includes(output.format),
        "unsupported_alpha",
        path + ".alpha",
        "Use WebM for transparent motion.",
      );
    const subtitle = output.subtitles;
    if (subtitle && subtitle.mode !== "none") {
      requireField(
        doc.captions.some((c) => c.locale === output.locale),
        "missing_captions",
        path + ".locale",
        "Choose a locale with caption cues.",
      );
      requireField(
        !still || subtitle.mode === "burn",
        "invalid_captions",
        path + ".subtitles",
        "Use burn for a still. Export sidecars with a movie.",
      );
      if (subtitle.mode !== "sidecar") {
        reference(subtitle.font, /\.(woff2|ttf|otf)$/, path + ".subtitles.font");
        requireField(
          subtitle.fontSize,
          "invalid_type",
          path + ".subtitles.fontSize",
          "Select a caption size in output pixels.",
        );
      }
    }
    if (!still && doc.captions.length)
      requireField(
        subtitle,
        "missing_caption_mode",
        path + ".subtitles",
        "Select burn, sidecar, both or explicitly none.",
      );
    if (output.mix || output.audio === "required")
      requireField(
        !still && output.format !== "gif" && output.audio !== "none",
        "unsupported_audio",
        path + ".audio",
        "Select MP4 or WebM for sound.",
      );

    requireField(
      still ? doc.posters.some((p) => p.id === output.poster) : !output.poster,
      "invalid_poster",
      path + ".poster",
      "Reference a named poster for stills only.",
    );
    requireField(
      output.safe < 0.5,
      "invalid_safe_area",
      path + ".safe",
      "Use a margin smaller than half the canvas.",
    );
    requireField(
      !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(output.id),
      "unsafe_path",
      path + ".id",
      "Use a portable output name.",
    );
  }
  const image = /\.(png|jpe?g|webp|svg)$/;
  for (const [i, scene] of doc.scenes.entries()) {
    const path = "$.scenes[" + i + "]";
    time(scene, path, 0, frames);
    validateKeys(scene, scene.camera, path + ".camera", true);
    const previous = doc.scenes[i - 1];
    const overlap = scene.transition?.frames ?? 0;
    requireField(
      (previous
        ? scene.start === previous.end - overlap &&
          scene.start > previous.start &&
          scene.end > previous.end
        : !scene.transition && scene.start === 0) &&
        (i !== doc.scenes.length - 1 || scene.end === frames) &&
        (!doc.scenes[i - 2] || scene.start >= doc.scenes[i - 2].end),
      "invalid_sequence",
      path,
      "Cover the whole canvas timeline in order. Declare transitions on incoming scenes.",
    );
    for (const [j, layer] of scene.layers.entries()) {
      const at = path + ".layers[" + j + "]";
      register(layer, at);
      layers.set(layer.id, layer);
      time(layer, at, scene.start, scene.end);
      if (layer.kind === "image" || layer.kind === "video")
        reference(layer.asset, layer.kind === "image" ? image : /\.(mov|mp4|webm)$/, at + ".asset");
      else
        requireField(
          !layer.asset,
          "invalid_layer",
          at + ".asset",
          "Use an image or video layer for a media asset.",
        );
      if (layer.mask) {
        reference(layer.mask, image, at + ".mask");
        requireField(
          layer.kind === "image",
          "invalid_mask",
          at + ".mask",
          "Supply a mask on a still image.",
        );
      }
      requireField(
        !layer.gradient || layer.kind === "rect",
        "invalid_layer",
        at + ".gradient",
        "Use a rectangle for a gradient.",
      );
      requireField(
        !layer.reflection || layer.kind === "image",
        "invalid_layer",
        at + ".reflection",
        "Reflect only a still image.",
      );
      if (layer.kind === "image" && layer.locked)
        requireField(
          (!layer.blend || layer.blend === "normal") &&
            (layer.opacity ?? 1) === 1 &&
            !layer.keys?.some((k) => k.property === "opacity" && k.value !== 1),
          "locked_layer",
          at,
          "Keep protected images fully opaque with normal blending. Apply effects behind the image.",
        );
      if (layer.tracking !== undefined || layer.minFontSize !== undefined)
        requireField(
          layer.kind === "text" && (!layer.minFontSize || layer.minFontSize <= layer.fontSize),
          "invalid_type",
          at,
          "Use text with a minimum size no greater than the authored size.",
        );
      if (layer.kind === "text") {
        reference(layer.font, /\.(woff2|ttf|otf)$/, at + ".font");
        requireField(layer.text && layer.fontSize, "invalid_type", at, "Supply text and fontSize.");
      } else
        requireField(
          !layer.text && !layer.font && !layer.fontSize,
          "invalid_layer",
          at,
          "Set typography on a text layer.",
        );
      if (layer.kind === "rect" || layer.kind === "text")
        requireField(layer.fill, "missing_field", at + ".fill", "Set a fill color.");
      validateKeys(layer, layer.keys, at + ".keys", false);
      requireField(
        (layer.speed === undefined && layer.trim === undefined) || layer.kind === "video",
        "invalid_clip",
        at,
        "Place speed and trim on a video layer.",
      );
      if (layer.grade)
        requireField(
          !layer.locked &&
            ["video", "image"].includes(layer.kind) &&
            Object.keys(layer.grade).length > 0,
          "invalid_grade",
          at + ".grade",
          "Grade unlocked image or video layers only.",
        );
      const variants = new Set();
      for (const entry of layer.variants ?? []) {
        requireField(
          !variants.has(entry.output) && doc.outputs.some((o) => o.id === entry.output),
          "invalid_variant",
          at + ".variants",
          "Use one layout per declared output.",
        );
        variants.add(entry.output);
      }
    }
  }
  const fields = { copy: "text", color: "fill", media: "asset", logo: "asset", font: "font" };
  for (const [i, slot] of doc.slots.entries()) {
    const layer = layers.get(slot.layer);
    requireField(
      layer &&
        !layer.locked &&
        fields[slot.type] === slot.field &&
        Object.hasOwn(layer, slot.field),
      "invalid_slot",
      "$.slots[" + i + "]",
      "Bind a compatible field of an unlocked layer.",
    );
  }
  for (const [i, track] of doc.tracks.entries()) {
    const path = "$.tracks[" + i + "]";
    time(track, path, 0, frames);
    if (track.marker)
      requireField(
        doc.markers?.some((m) => m.id === track.marker && m.frame === track.start),
        "sync_mismatch",
        path + ".marker",
        "Align the track start with the selected marker.",
      );

    reference(track.asset, /\.(mp3|wav|mp4|webm|mov)$/, path + ".asset");
    requireField(
      (track.fadeIn ?? 0) + (track.fadeOut ?? 0) <= track.end - track.start,
      "invalid_fade",
      path,
      "Shorten the fades to fit the track.",
    );
  }
  const lastCue = new Map();
  doc.captions.forEach((c, i) => {
    const at = "$.captions[" + i + "]";
    time(c, at, 0, frames);
    requireField(
      c.start >= (lastCue.get(c.locale) ?? 0),
      "caption_overlap",
      at,
      "Keep cues in order and avoid overlaps within a locale.",
    );
    lastCue.set(c.locale, c.end);
    requireField(
      c.text
        .replace(/\r\n?/g, "\n")
        .split("\n")
        .every((line) => line.trim()),
      "invalid_caption",
      at + ".text",
      "Use nonempty caption lines.",
    );
    if (c.voice) {
      const voice = doc.tracks.find((t) => t.id === c.voice && t.role === "voice");
      requireField(
        voice &&
          (!voice.locale || voice.locale === c.locale) &&
          c.start >= voice.start &&
          c.end <= voice.end,
        "caption_timing",
        at + ".voice",
        "Match the cue to its voice locale and interval.",
      );
    }
  });
  return doc;
}

export function initialDocument(id) {
  const doc = structuredClone(example);
  if (id !== undefined) doc.id = id;
  return validateDocument(doc);
}

export function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (isObject(value))
    return (
      "{" +
      Object.keys(value)
        .sort()
        .map((key) => JSON.stringify(key) + ":" + canonical(value[key]))
        .join(",") +
      "}"
    );
  return JSON.stringify(value);
}

export function documentHash(doc) {
  return createHash("sha256")
    .update(canonical(validateDocument(doc)))
    .digest("hex");
}
