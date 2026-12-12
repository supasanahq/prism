// Procedural light plates and a contact shadow. The photographed subject is separate.
import sharp from "sharp";
import { writeFileSync } from "node:fs";

const width = 720;
const height = 1280;
const save = async (id, data) => {
  const bytes = await sharp(data, { raw: { width, height, channels: 4 } })
    .png()
    .toBuffer();
  writeFileSync("assets/" + id + ".png", bytes, { flag: "wx" });
};
const g = (n) => Math.exp(-n * n);
for (const id of ["room", "sun", "floor"]) {
  const pixels = Buffer.alloc(width * height * 4);
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const x = (i - width / 2) / width;
      const y = j / height;
      const scatter = g(x / 0.52) * g((y - 0.58) / 0.29);
      const rim = g((y - 0.71) / 0.13) * g(x / 0.54);
      const beam = g((x + 0.49 * (y - 0.58)) / 0.26) * g((y - 0.52) / 0.34);
      const surface = g((y - 0.775) / 0.06);
      const ambient = g((x + 0.12) / 0.55) * g((y - 0.78) / 0.16);
      const shadow = Math.max(0, 1 - g((y - 0.804) / 0.014) * Math.exp(-((x / 0.33) ** 6)));
      const rgba =
        id === "room"
          ? [
              22 + 166 * scatter + 62 * rim,
              3 + 25 * scatter + 27 * rim,
              10 + 16 * scatter + 17 * rim,
              255,
            ]
          : id === "sun"
            ? [255, 167, 95, 188 * beam]
            : [
                12 + (70 * surface + 54 * ambient) * shadow,
                2 + 23 * ambient * shadow,
                7 + 11 * ambient * shadow,
                255 / (1 + Math.exp(-360 * (y - 0.752))),
              ];
      for (let c = 0; c < 4; c++)
        pixels[(j * width + i) * 4 + c] = Math.min(255, Math.round(rgba[c]));
    }
  await save(id, pixels);
}
