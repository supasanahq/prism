import { DocumentError } from "../runtime/src/document.mjs";
import { seconds } from "../runtime/src/timeline.mjs";

const pad = (n, d = 2) => String(n).padStart(d, "0");
function stamp(canvas, frame) {
  const ms = Math.round(1000 * seconds(canvas, frame));
  return (
    pad(Math.floor(ms / 3600000)) +
    ":" +
    pad(Math.floor(ms / 60000) % 60) +
    ":" +
    pad(Math.floor(ms / 1000) % 60) +
    "." +
    pad(ms % 1000, 3)
  );
}
export function captions(doc, output, mix) {
  const mode = output.subtitles?.mode ?? "none";
  const cues =
    mode === "none"
      ? []
      : doc.captions.filter((c) => c.locale === output.locale).sort((a, b) => a.start - b.start);
  if (mix)
    for (const cue of cues) {
      if (!cue.voice) continue;
      const voice = mix.tracks.find((track) => track.id === cue.voice);
      if (!voice || voice.end_sample < Math.round(seconds(doc.canvas, cue.end) * mix.sample_rate))
        throw new DocumentError(
          "caption_overrun",
          "caption." + cue.id,
          "Shorten the cue to fit the decoded narration or select a longer recording.",
        );
    }
  let vtt;
  if (["both", "sidecar"].includes(mode)) {
    const lines = cues.map((c) => {
      const text = c.text
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replace(/\r\n?/g, "\n");
      return (
        c.id +
        "\n" +
        stamp(doc.canvas, c.start) +
        " --> " +
        stamp(doc.canvas, c.end) +
        "\n" +
        text +
        "\n\n"
      );
    });
    vtt = "WEBVTT\n\n" + lines.join("");
  }
  return { vtt, cues, burn: ["both", "burn"].includes(mode) };
}

export async function prepareCaptions(page, doc, output, fonts) {
  const { burn, cues } = captions(doc, output);
  if (!burn) return [];
  const style = output.subtitles;
  const error = await page.evaluate(
    ({ output, font, cues }) => {
      const { width, height, safe, subtitles } = output;
      const { fontSize, maxLines = 2, fill = "#ffffff", background = "#121212e6" } = subtitles;
      const text = window.document.createElement("div");
      text.id = "prism-captions";
      text.dir = "auto";
      text.lang = output.locale;
      const inset = Math.ceil(width * safe);
      Object.assign(text.style, {
        position: "absolute",
        boxSizing: "border-box",
        bottom: Math.ceil(height * safe) + "px",
        left: "50%",
        transform: "translateX(-50%)",
        width: "max-content",
        maxWidth: width - 2 * inset + "px",
        whiteSpace: "pre-wrap",
        overflowWrap: "anywhere",
        textWrap: "balance",
        textAlign: "center",
        fontFamily: font,
        fontSize: fontSize + "px",
        lineHeight: "1.25",
        color: fill,
        background,
        padding: "0.2em 0.45em",
        zIndex: "100000",
      });
      window.document.body.append(text);
      for (const cue of cues) {
        text.textContent = cue.text;
        const r = text.getBoundingClientRect();
        if (
          r.height > (maxLines * 1.25 + 0.4) * fontSize + 1 ||
          r.top < height * safe ||
          text.scrollWidth > text.clientWidth + 1
        )
          return cue.id;
      }
      text.hidden = true;
    },
    { output, font: fonts.get(style.font), cues },
  );
  if (error)
    throw new DocumentError(
      "caption_overflow",
      "caption." + error,
      "Split this cue or adjust the declared subtitle size and safe margin.",
    );
  return cues;
}
