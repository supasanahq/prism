// Input: a manifest approved for this specific sample. No implicit media search.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const approved = JSON.parse(readFileSync("approved.json", "utf8"));
const names = [
  "product.png",
  "mask.png",
  "mark.svg",
  "cormorant.ttf",
  "geist.ttf",
  "room.png",
  "sun.png",
  "floor.png",
  "music.wav",
  "line-0.wav",
  "line-1.wav",
  "line-2.wav",
];
const assets = names.map((name) => {
  const path = "assets/" + name;
  const entry = approved.find((a) => a.path === path);
  const digest = createHash("sha256").update(readFileSync(path)).digest("hex");
  if (!entry || entry.sha256 !== digest || !entry.attribution)
    throw Error("Missing approval, credit or matching hash for " + name);
  return { ...entry, id: name.split(".")[0] };
});
const box = (x, y, width, height) => ({ x, y, width, height });
const variant = (box, fontSize) => [{ output: "poster", box, fontSize }];
const key = (frame, property, value, ease = "out") => ({ frame, property, value, ease });
const shots = [
  ["cherry", "Black cherry", "EAU DE PARFUM", "Black cherry, just before dark."],
  ["cedar", "Smoked cedar", "", "Then, a trace of smoked cedar."],
  ["close", "After dusk", "ORÉE    /    N° 03", "Orée. Number three."],
];
const scenes = shots.map(([id, title, foot], i) => {
  const start = i * 150;
  const end = start + 150;
  const layer = (name, kind, box, props) => ({
    id: id + "-" + name,
    start,
    end,
    kind,
    box,
    locked: false,
    ...props,
  });
  const image = (name, bounds, props) => layer(name, "image", bounds, { asset: name, ...props });
  const plate = (name, props = {}) =>
    image(name, box(0, 0, 1080, 1920), {
      fit: "stretch",
      variants: variant(box(0, 0, 1080, 1350)),
      ...props,
    });
  const copy = { align: "center", fill: "#ffe6c0", safe: true, maxLines: 1 };
  const beam = i === 1 ? 1 : -1;
  const layers = [
    plate("room"),
    plate("sun", {
      box: box(-360, 0, 1800, 1920),
      variants: variant(box(-360, 0, 1800, 1350)),
      blend: "screen",
      keys: [key(start, "x", beam * 325, "in-out"), key(end - 1, "x", -beam * 325)],
    }),
    plate("floor"),
    image(
      "product",
      [box(116, 324, 848, 1272), box(-90, 376, 1260, 1890), box(188, 534, 704, 1056)][i],
      {
        locked: true,
        mask: "mask",
        fit: "contain",
        variants: variant(box(260, 304, 560, 840)),
        shadow: { x: 0, y: 14, blur: 20, color: "#2000076b" },
      },
    ),
    image("mark", box(480, 117, 120, 96), { safe: true, variants: variant(box(490, 73, 100, 80)) }),
  ];
  layers.push(
    layer("title", "text", box(60, [217, 240, 258][i], 960, 174), {
      ...copy,
      text: title,
      font: "cormorant",
      fontSize: [120, 122, 155][i],
      minFontSize: 91,
      tracking: -0.035,
      variants: variant(box(60, 160, 960, 140), 123),
      keys: [
        key(start, "y", 32),
        key(start + 36, "y", 0),
        key(start, "opacity", 0),
        key(start + 24, "opacity", 1),
      ],
    }),
  );
  if (foot)
    layers.push(
      layer("signature", "text", box(65, 1720, 950, 64), {
        ...copy,
        text: foot,
        font: "geist",
        fontSize: 32,
        tracking: 0.21,
        variants: variant(box(65, 1200, 950, 55), 28),
      }),
    );
  return { id, start, end, layers };
});

const tracks = shots.map(([id], i) => ({
  id: "voice-" + id,
  role: "voice",
  asset: "line-" + i,
  locale: "en",
  gainDb: -3,
  start: i * 150 + 30,
  end: i * 150 + 126,
}));
const captions = tracks.map(({ id, start, locale }, i) => ({
  id: "cue-" + i,
  locale,
  voice: id,
  text: shots[i][3],
  start,
  end: start + [81, 84, 66][i],
}));
tracks.push({
  id: "bed",
  role: "music",
  asset: "music",
  gainDb: -6,
  start: 0,
  end: 450,
  fadeIn: 4,
  fadeOut: 38,
});
const vertical = { width: 1080, height: 1920, safe: 0.05 };
const poster = "settled";
const doc = {
  version: 1,
  id: "oree",
  canvas: {
    width: 1080,
    height: 1920,
    frames: 450,
    fps: { numerator: 30, denominator: 1 },
    background: "#16030a",
  },
  assets,
  slots: [{ id: "headline", layer: "close-title", field: "text", type: "copy" }],
  scenes,
  tracks,
  captions,
  posters: [0, 60, 149, 150, 210, 299, 300, 360, 449].map((frame) => ({
    id: frame === 360 ? poster : "at-" + frame,
    frame,
  })),
  outputs: [
    { ...vertical, id: "poster", height: 1350, format: "png", poster },
    { ...vertical, id: "frame", format: "png", poster },
    {
      ...vertical,
      id: "reel",
      format: "mp4",
      locale: "en",
      audio: "required",
      mix: { duckDb: -7, attackMs: 16, releaseMs: 240 },
      subtitles: { mode: "sidecar" },
    },
  ],
};
const edits = [
  ...shots.map(([id]) => ({
    id: id + "-mark",
    set: {
      box: box(495, 129, 90, 72),
      variants: variant(box(500, 81, 80, 64)),
    },
  })),
  { id: "close-title", set: { text: "À la nuit tombée" } },
  { id: "bed", set: { gainDb: -12 } },
];
process.stdout.write(JSON.stringify(process.argv[2] === "revise" ? edits : doc, null, 2) + "\n");
