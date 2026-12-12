import { fields, range, check } from "./geometry.mjs";

const limits = {
  exposure: [-4, 4],
  contrast: [0, 3],
  saturation: [0, 3],
  temperature: [-1, 1],
  blur: [0.3, 50],
  sharpen: [0.3, 10],
  grain: [0, 1],
  vignette: [0, 1],
  seed: [0, 4294967295],
};
const linear = Float64Array.from({ length: 256 }, (_, i) =>
  i <= 10 ? i / 3294.6 : ((i / 255 + 0.055) / 1.055) ** 2.4,
);
const encode = (x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
const clamp = (x) => Math.round(Math.max(0, Math.min(255, x)));

// RGB operations in linear light. One seeded noise value per pixel across channels.
export function adjust({ data, width, height }, options) {
  fields(options, Object.keys(limits), "adjust");
  for (const [key, value] of Object.entries(options))
    check(range(value, ...limits[key]), "adjust." + key);
  const {
    temperature = 0,
    exposure = 0,
    saturation = 1,
    contrast = 1,
    vignette = 0,
    grain = 0,
    seed = 0,
  } = options;
  check(
    Number.isInteger(seed) && (!grain || options.seed !== undefined),
    "adjust.seed",
    "Choose a 32-bit unsigned seed for repeatable grain.",
  );
  const gain = 2 ** exposure;
  let random = seed;
  for (let row = 0, i = 0; row < height; row++)
    for (let col = 0; col < width; col++, i += 4) {
      const x = ((col + 0.5) * 2) / width - 1,
        y = ((row + 0.5) * 2) / height - 1;
      const light = gain * (1 - (vignette * (x * x + y * y)) / 2);
      const r = linear[data[i]] * (1 + temperature * 0.25),
        g = linear[data[i + 1]],
        b = linear[data[i + 2]] * (1 - temperature * 0.25);
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
      const noise = (random / 4294967296 - 0.5) * 64 * grain;
      for (let c = 0; c < 3; c++) {
        const input = c === 0 ? r : c === 1 ? g : b;
        const v = (l + (input - l) * saturation) * light;
        data[i + c] = clamp(encode((v - 0.18) * contrast + 0.18) * 255 + noise);
      }
    }
}
