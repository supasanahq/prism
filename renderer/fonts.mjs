import { RenderError } from "./offline.mjs";

// A generated name prevents collisions with local OS fonts. The face is always
// resolved from digest-checked project bytes, never by a user-supplied CSS URL.
export async function resolveFonts({ page, asset }, document, output) {
  const ids = new Set(
    document.scenes.flatMap((s) => s.layers.filter((l) => l.kind === "text").map((l) => l.font)),
  );
  if (["burn", "both"].includes(output?.subtitles?.mode)) ids.add(output.subtitles.font);
  const fonts = new Map();
  for (const id of ids) {
    const source = await asset(id);
    if (!source.startsWith("data:font/")) throw new RenderError("invalid_font");
    const family = "Prism_" + id;
    const ready = await page.evaluate(
      async ({ family, source }) => {
        try {
          const face = await new FontFace(family, 'url("' + source + '")').load();
          window.document.fonts.add(face);
          await window.document.fonts.ready;
          return face.status === "loaded" && window.document.fonts.check("16px " + family);
        } catch {
          return false;
        }
      },
      { family, source },
    );
    if (!ready) throw new RenderError("invalid_font");
    fonts.set(id, family);
  }
  return fonts;
}
