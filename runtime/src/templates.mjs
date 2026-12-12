import { DocumentError, validateDocument } from "./document.mjs";

// Each layout has its own headline, logo, product and horizon coordinates.
// Keep the foreground intact instead of center-cropping the poster to fit.
const layouts = {
  poster: {
    size: [1080, 1350],
    logo: [84, 84, 200, 64],
    title: [84, 204, 912, 264, 114],
    product: [207, 490, 666, 752],
    horizon: 1070,
  },
  banner: {
    size: [1600, 600],
    logo: [110, 58, 186, 56],
    title: [110, 161, 804, 364, 108],
    product: [960, 50, 510, 490],
    horizon: 440,
  },
  thumbnail: {
    size: [1280, 720],
    logo: [88, 66, 182, 55],
    title: [88, 184, 580, 392, 102],
    product: [711, 68, 470, 584],
    horizon: 534,
  },
  carousel: {
    size: [1080, 1080],
    logo: [80, 76, 184, 58],
    title: [80, 174, 920, 233, 96],
    product: [201, 426, 678, 578],
    horizon: 823,
  },
  mockup: {
    size: [1440, 1080],
    logo: [108, 102, 201, 60],
    title: [108, 271, 572, 572, 94],
    product: [734, 126, 572, 795],
    horizon: 742,
  },
};
function box([x, y, width, height]) {
  return { x, y, width, height };
}
function bounds(key, layout) {
  const [width, height] = layout.size;
  if (key === "ground") return { x: 0, y: layout.horizon, width, height: height - layout.horizon };
  if (key === "background") return { x: 0, y: 0, width, height };
  return box(layout[key]);
}
function requireSpec(value, field, remedy) {
  if (!value) throw new DocumentError("invalid_template", "template." + field, remedy);
}
export function design(spec) {
  requireSpec(
    spec && typeof spec === "object" && !Array.isArray(spec),
    "input",
    "Supply a product design brief.",
  );
  const keys = [
    "id",
    "assets",
    "product",
    "font",
    "logo",
    "mask",
    "plate",
    "headlines",
    "paper",
    "ink",
    "light",
  ];
  requireSpec(
    Object.keys(spec).every((k) => keys.includes(k)),
    "input",
    "Choose supported product design fields.",
  );
  const {
    id = "campaign",
    assets,
    product,
    font,
    logo,
    mask,
    plate,
    headlines,
    paper = "#eddfcc",
    ink = "#231c18",
    light = "#fbf8f2",
  } = spec;
  requireSpec(
    Array.isArray(headlines) &&
      headlines.length > 0 &&
      headlines.length <= 12 &&
      headlines.every((h) => typeof h === "string" && h.trim()),
    "headlines",
    "Supply one to twelve nonempty headlines.",
  );
  requireSpec(
    Array.isArray(assets) &&
      typeof font === "string" &&
      typeof product === "string" &&
      typeof logo === "string",
    "assets",
    "Declare local product, font and logo assets.",
  );
  const frames = headlines.length;
  const posters = headlines.map((_, frame) => ({ id: "page-" + (frame + 1), frame }));
  const targets = Object.keys(layouts).flatMap((name) =>
    name === "carousel"
      ? posters.map((_, i) => ({ name, id: "carousel-" + (i + 1), page: i }))
      : [{ name, id: name, page: 0 }],
  );
  const outputs = targets.map(({ name, id, page }) => {
    const [width, height] = layouts[name].size;
    return { id, width, height, safe: 0.06, format: "png", poster: posters[page].id };
  });
  function place(key, fields) {
    const base = layouts.poster;
    const variants = targets
      .filter((t) => t.name !== "poster")
      .map(({ name, id }) => {
        const layout = layouts[name];
        const entry = { output: id, box: bounds(key, layout) };
        if (key === "title") entry.fontSize = layout.title[4];
        return entry;
      });
    return { box: bounds(key, base), variants, start: 0, end: frames, locked: false, ...fields };
  }
  const slots = [
    { id: "brand-mark", type: "logo", layer: "wordmark", field: "asset" },
    { id: "paper-color", type: "color", layer: "paper", field: "fill" },
  ];
  const layers = [
    place("background", {
      id: "paper",
      kind: "rect",
      fill: paper,
      gradient: { angle: 120, to: light },
    }),
  ];
  if (plate !== undefined) {
    layers.push(place("background", { id: "backdrop", kind: "image", asset: plate, fit: "cover" }));
    slots.push({ id: "environment", type: "media", layer: "backdrop", field: "asset" });
  }
  layers.push(
    place("ground", {
      id: "surface",
      kind: "rect",
      fill: "#00000010",
      gradient: { angle: 180, to: "#ffffff12" },
    }),
  );
  layers.push(
    place("logo", { id: "wordmark", kind: "image", asset: logo, fit: "contain", safe: true }),
  );
  for (const [index, text] of headlines.entries()) {
    const id = "headline-" + (index + 1);
    layers.push(
      place("title", {
        id,
        kind: "text",
        text,
        font,
        fontSize: layouts.poster.title[4],
        minFontSize: 36,
        lineHeight: 1.04,
        tracking: -0.035,
        maxLines: 3,
        fill: ink,
        safe: true,
        start: index,
        end: index + 1,
      }),
    );
    slots.push({ id: "copy-" + (index + 1), layer: id, field: "text", type: "copy" });
  }
  const hero = place("product", {
    id: "subject",
    kind: "image",
    asset: product,
    locked: true,
    fit: "contain",
    safe: true,
    shadow: { x: 10, y: 15, blur: 17, color: "#38241035" },
  });
  if (mask !== undefined) hero.mask = mask;
  layers.push(hero);
  return validateDocument({
    id,
    version: 1,
    assets,
    canvas: {
      width: 1080,
      height: 1350,
      frames,
      fps: { numerator: 30, denominator: 1 },
      background: paper,
    },
    slots,
    scenes: [{ id: "layout", start: 0, end: frames, layers }],
    posters,
    outputs,
    tracks: [],
    captions: [],
  });
}
