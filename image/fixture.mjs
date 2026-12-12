import sharp from "sharp";
// A separate silhouette with known label and background samples for model evaluation.
export async function bottle() {
  const raw = Buffer.alloc(320 * 320 * 3);
  for (let y = 0; y < 320; y++)
    for (let x = 0; x < 320; x++) {
      const dx = Math.abs(x - 160);
      const cap = y >= 30 && y < 76 && dx < 31;
      const glass =
        (y >= 76 && y < 96 && dx < 21) ||
        (y >= 96 && y < 290 && dx < Math.min(70, 20 + 2 * (y - 96), 62 + 290 - y));
      const label = dx < 53 && y > 147 && y < 219;
      const ink = label && dx < 33 && ((y > 175 && y < 179) || (y > 190 && y < 193));
      raw.set(
        ink || cap
          ? [35, 26, 18]
          : label
            ? [238, 219, 179]
            : glass
              ? [160 - dx, 85 - dx, 22]
              : [243, 242, 238],
        (320 * y + x) * 3,
      );
    }
  return sharp(raw, { raw: { width: 320, height: 320, channels: 3 } })
    .png()
    .toBuffer();
}
