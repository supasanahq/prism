import { DocumentError } from "../runtime/src/document.mjs";

export function check(
  valid,
  field,
  remedy = "Check the supported values in the local image contract.",
  code = "invalid_field",
) {
  if (!valid) throw new DocumentError(code, field, remedy);
}
export function fields(obj, names, field) {
  check(obj && typeof obj === "object" && !Array.isArray(obj), field);
  for (const key of Object.keys(obj)) check(names.includes(key), field + "." + key);
}
export const range = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
export const pixelLimit = 16777216;
export function dimensions(w, h, field) {
  check(
    Number.isSafeInteger(w) &&
      Number.isSafeInteger(h) &&
      range(w, 1, 16384) &&
      range(h, 1, 16384) &&
      w * h <= pixelLimit,
    field,
    "Use positive integer dimensions up to 16384 per side and 16777216 pixels total.",
    "dimension_limit",
  );
}

// Project the unit square into a clockwise convex source quadrilateral.
// Coordinates are pixel centers, so mapping the four corners to themselves is exact.
export function rectify({ data, width: w, height: h }, options) {
  const field = "perspective";
  fields(options, ["points", "width", "height"], field);
  const { points, width, height } = options;
  dimensions(width, height, field);
  const remedy =
    "Use four clockwise source pixel centers from top left, within 0.." +
    (w - 1) +
    " and 0.." +
    (h - 1) +
    ".";
  check(
    width >= 2 &&
      height >= 2 &&
      Array.isArray(points) &&
      points.length === 4 &&
      points.every(
        (p) => Array.isArray(p) && p.length === 2 && range(p[0], 0, w - 1) && range(p[1], 0, h - 1),
      ),
    field + ".points",
    remedy,
  );
  for (let i = 0; i < 4; i++) {
    const [x, y] = points[i],
      [u, v] = points[(i + 1) % 4],
      [a, b] = points[(i + 2) % 4];
    check((u - x) * (b - y) - (v - y) * (a - x) > 1e-6, field + ".points", remedy);
  }
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = points;
  const dx = x0 - x1 + x2 - x3,
    dy = y0 - y1 + y2 - y3;
  const det = (x1 - x2) * (y3 - y2) - (x3 - x2) * (y1 - y2);
  const g = (dx * (y3 - y2) - dy * (x3 - x2)) / det,
    hp = ((x1 - x2) * dy - (y1 - y2) * dx) / det;
  const out = Buffer.alloc(width * height * 4);
  for (let row = 0; row < height; row++) {
    const v = row / (height - 1);
    for (let col = 0; col < width; col++) {
      const u = col / (width - 1),
        d = 1 + g * u + hp * v;
      const x = Math.min(
        w - 1,
        Math.max(0, ((x1 - x0 + g * x1) * u + (x3 - x0 + hp * x3) * v + x0) / d),
      );
      const y = Math.min(
        h - 1,
        Math.max(0, ((y1 - y0 + g * y1) * u + (y3 - y0 + hp * y3) * v + y0) / d),
      );
      const l = Math.floor(x),
        t = Math.floor(y),
        a = x - l,
        b = y - t;
      const p = 4 * (t * w + l),
        q = p + (l + 1 < w ? 4 : 0),
        next = t + 1 < h ? w * 4 : 0;
      // Weight by coverage before interpolation to avoid halos around a cutout.
      const k0 = (1 - a) * (1 - b) * data[p + 3],
        k1 = a * (1 - b) * data[q + 3],
        k2 = (1 - a) * b * data[p + next + 3],
        k3 = a * b * data[q + next + 3];
      const alpha = k0 + k1 + k2 + k3,
        offset = 4 * (row * width + col);
      out[offset + 3] = Math.round(alpha);
      if (alpha > 0)
        for (let c = 0; c < 3; c++)
          out[offset + c] = Math.round(
            (k0 * data[p + c] +
              k1 * data[q + c] +
              k2 * data[p + next + c] +
              k3 * data[q + next + c]) /
              alpha,
          );
    }
  }
  return { data: out, width, height };
}
