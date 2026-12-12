import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { soundFixture } from "./sound-fixture.mjs";
import { withComposition, hash } from "./scene.mjs";
import { render } from "./export.mjs";
import { validateDocument } from "../runtime/src/document.mjs";
import { captions } from "./captions.mjs";

function setup(t) {
  const scene = soundFixture(t);
  const { doc, output, font } = scene;
  output.subtitles = { mode: "both", font: font(), fontSize: 18, maxLines: 2 };
  doc.captions = [
    { id: "line", start: 9, end: 21, voice: "narration", locale: "en", text: "A & B <quiet>" },
    {
      id: "parole",
      start: 9,
      end: 19,
      voice: "replacement",
      locale: "fr",
      text: "Le parfum d’été\nà l’aube.",
    },
    {
      id: "sprache",
      start: 9,
      end: 21,
      voice: "overrun",
      locale: "de",
      text: "Der Duft des Sommers.",
    },
  ];
  return scene;
}

test("localized caption overlay, escaped WebVTT and voice track share frame boundaries", async (t) => {
  const { doc, workspace, output, options } = setup(t);
  const vtt = captions(doc, output).vtt;
  assert.equal(vtt, "WEBVTT\n\nline\n00:00:00.300 --> 00:00:00.700\nA &amp; B &lt;quiet&gt;\n\n");
  output.locale = "fr";
  const { result } = await withComposition(options, async ({ capture }) => {
    const before = await capture(8),
      start = await capture(9),
      during = await capture(12),
      end = await capture(19);
    assert.equal(before.sha256, end.sha256);
    assert.equal(start.sha256, during.sha256);
    assert.notEqual(start.sha256, before.sha256);
    const b = during.bounds.find((b) => b.id === "parole");
    assert(b.height >= 45 && b.x >= 15 && b.y + b.height <= 171);
    return during.sha256;
  });
  const receipt = await render(options);
  assert.equal(receipt.preencode[0].sha256, result);
  assert.equal(receipt.mix.tracks[1].id, "replacement");
  const text = readFileSync(join(workspace, receipt.captions.sidecar.path), "utf8");
  assert.equal(hash(text), receipt.captions.sidecar.sha256);
  assert.equal(
    text,
    "WEBVTT\n\nparole\n00:00:00.300 --> 00:00:00.633\nLe parfum d’été\nà l’aube.\n\n",
  );
  assert.equal(receipt.captions.burned, true);
  output.subtitles = { mode: "sidecar" };
  await withComposition(options, async ({ capture }) => {
    assert.equal((await capture(8)).sha256, (await capture(9)).sha256);
  });
});

test("caption overflow, overlaps, mismatched narration and timing never publish partial output", async (t) => {
  const { doc, workspace, output, options } = setup(t);
  output.locale = "fr";
  const cue = doc.captions[1];
  cue.end = 20;
  await assert.rejects(render(options), { code: "caption_overrun", field: "caption.parole" });
  cue.end = 19;
  cue.text = "Traduction étendue ".repeat(20);
  await assert.rejects(render(options), { code: "caption_overflow", field: "caption.parole" });
  cue.text = "Un parfum";
  output.locale = "de";
  await assert.rejects(render(options), { code: "speech_overrun" });
  assert.deepEqual(readdirSync(join(workspace, "renders")), []);
  cue.voice = "narration";
  assert.throws(() => validateDocument(doc), { code: "caption_timing" });
  cue.voice = "replacement";
  doc.captions.push({ ...cue, id: "overlap" });
  assert.throws(() => validateDocument(doc), { code: "caption_overlap" });
});
