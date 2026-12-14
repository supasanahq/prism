import { adjust } from "./adjust.mjs";
import { check, dimensions, fields, range } from "./geometry.mjs";

const validId = (id) => typeof id === "string" && /^[a-z][a-z0-9_-]{0,63}$/.test(id);
const controls = {
  opacity: [0, 1],
  exposure: [-4, 4],
  temperature: [-1, 1],
  shadows: [-1, 1],
  highlights: [-1, 1],
};
const hslControls = { hue: [-180, 180], saturation: [-1, 1], lightness: [-1, 1] };

function checkControls(values, limits, path) {
  for (const [name, [low, high]] of Object.entries(limits)) {
    if (Object.hasOwn(values, name)) {
      check(
        range(values[name], low, high),
        path + "." + name,
        `Choose a number in [${low}, ${high}].`,
      );
    }
  }
}

// Validate even bypassed entries so toggling an adjustment never reveals a missing input.
export function validateGrade(stack) {
  check(
    Array.isArray(stack) && stack.length <= 32,
    "stack",
    "Supply up to 32 ordered adjustments.",
  );
  const masks = new Set();
  const ids = new Set();
  for (const [index, layer] of stack.entries()) {
    const path = "stack." + index;
    fields(layer, ["id", "enabled", "mask", "curve", "hsl", ...Object.keys(controls)], path);
    check(validId(layer.id) && !ids.has(layer.id), path + ".id", "Use a unique adjustment ID.");
    ids.add(layer.id);
    if (layer.enabled !== undefined) check(typeof layer.enabled === "boolean", path + ".enabled");
    if (layer.mask !== undefined) {
      check(validId(layer.mask), path + ".mask", "Supply a mask asset ID.");
      masks.add(layer.mask);
    }
    checkControls(layer, controls, path);
    const { curve, hsl } = layer;
    if (curve !== undefined) {
      const remedy = "Supply 2–32 [x,y] pairs in [0,1] with x strictly increasing from 0 to 1.";
      check(Array.isArray(curve) && range(curve.length, 2, 32), path + ".curve", remedy);
      for (const [i, pair] of curve.entries()) {
        check(
          Array.isArray(pair) &&
            pair.length === 2 &&
            range(pair[0], 0, 1) &&
            range(pair[1], 0, 1) &&
            (i === 0 ? pair[0] === 0 : pair[0] > curve[i - 1][0]) &&
            (i !== curve.length - 1 || pair[0] === 1),
          path + ".curve." + i,
          remedy,
        );
      }
    }
    if (hsl !== undefined) {
      fields(hsl, ["center", "width", ...Object.keys(hslControls)], path + ".hsl");
      check(range(hsl.center, 0, 360), path + ".hsl.center", "Use hue in degrees from 0 to 360.");
      check(range(hsl.width, 1, 180), path + ".hsl.width", "Use a half-width of 1–180 degrees.");
      checkControls(hsl, hslControls, path + ".hsl");
    }
  }
  return [...masks];
}

const clamp = (value) => Math.min(1, Math.max(0, value));
function smooth(value) {
  const x = clamp(value);
  return x * x * (3 - 2 * x);
}

function sample(curve, x) {
  if (!curve) return x;
  let i = 1;
  while (curve[i][0] < x) i++;
  const [a, b] = curve[i - 1];
  const [c, d] = curve[i];
  return b + (d - b) * ((x - a) / (c - a));
}

// These two controls act on each channel independently. Reuse the photo/1 transfer
// function on a ramp, then apply the master curve once per possible channel value.
function channelTable({ exposure = 0, temperature = 0, curve }) {
  const data = Buffer.alloc(256 * 4);
  for (let i = 0; i < 256; i++) data.fill(i, i * 4, i * 4 + 3);
  adjust({ data, width: 256, height: 1 }, { exposure, temperature });
  return Float64Array.from(data, (byte) => sample(curve, byte / 255));
}

// CSS Color 4 hue convention. Fade to zero at either edge of a circular range.
function applyHsl(rgb, { center, width, hue = 0, saturation = 0, lightness = 0 }) {
  const r = rgb[0],
    g = rgb[1],
    b = rgb[2];
  const max = Math.max(r, g, b),
    min = Math.min(r, g, b);
  const delta = max - min;
  if (!delta) return;
  const sector =
    max === r ? (g - b) / delta : max === g ? 2 + (b - r) / delta : 4 + (r - g) / delta;
  const degrees = (sector * 60 + 360) % 360;
  const distance = Math.abs(degrees - center);
  const weight = 1 - smooth(Math.min(distance, 360 - distance) / width);
  if (!weight) return;
  const midpoint = (max + min) / 2;
  const s = clamp(delta / (1 - Math.abs(2 * midpoint - 1)) + saturation * weight);
  const l = clamp(midpoint + lightness * weight);
  const h = (degrees + hue * weight + 360) % 360;
  const amplitude = s * Math.min(l, 1 - l);
  for (let c = 0; c < 3; c++) {
    const phase = (12 - 4 * c + h / 30) % 12;
    rgb[c] = l - amplitude * Math.max(-1, Math.min(phase - 3, 9 - phase, 1));
  }
}

function apply(data, layer, mask, lock) {
  const { enabled = true, opacity = 1, shadows = 0, highlights = 0, hsl } = layer;
  if (!enabled || opacity === 0) return;
  const table = channelTable(layer);
  const rgb = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3] || lock?.[i + 3]) continue;
    const mix = mask ? opacity * (mask[i + 3] / 255) : opacity;
    if (!mix) continue;
    for (let c = 0; c < 3; c++) rgb[c] = table[4 * data[i + c] + c];
    if (shadows || highlights) {
      const y = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
      const lift =
        0.35 * (shadows * (1 - smooth(y / 0.65)) + highlights * smooth((y - 0.35) / 0.65));
      for (let c = 0; c < 3; c++) rgb[c] = clamp(rgb[c] + lift);
    }
    if (hsl) applyHsl(rgb, hsl);
    for (let c = 0; c < 3; c++) {
      const old = data[i + c];
      data[i + c] = Math.round(old + mix * (255 * clamp(rgb[c]) - old));
    }
  }
}

// Decode and bind assets to project revisions in the worker. Always start with
// a fresh copy so undo and reordering can replay against the original pixels.
export function grade(source, stack, masks = {}, lock) {
  const ids = validateGrade(stack);
  const { width, height } = source;
  dimensions(width, height, "asset");
  const valid = (raster) =>
    raster?.width === width &&
    raster.height === height &&
    Buffer.isBuffer(raster.data) &&
    raster.data.length === 4 * width * height;
  check(valid(source), "asset", "Use oriented RGBA source pixels.");
  const remedy = "Supply a decoded mask matching the oriented source dimensions.";
  if (lock !== undefined) check(valid(lock), "lock", remedy, "invalid_mask");
  for (const id of ids)
    check(Object.hasOwn(masks, id) && valid(masks[id]), "mask." + id, remedy, "invalid_mask");
  const data = Buffer.from(source.data);
  for (const layer of stack) {
    apply(data, layer, layer.mask === undefined ? undefined : masks[layer.mask].data, lock?.data);
  }
  return { data, width, height };
}
