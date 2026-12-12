// A 15-second original score. Resonant struck partials and a bowed bass drone.
// Generate a PCM master once, then use that fixed recording for both revisions.
import { writeFileSync } from "node:fs";

const rate = 48000;
const length = 15 * rate;
const stems = new Float64Array(length * 2);
const tau = 2 * Math.PI;
function play(at, note, gain, pan, sustain = false) {
  const hz = 440 * 2 ** ((note - 69) / 12);
  for (let i = rate * at; i < length; i++) {
    const t = i / rate - at;
    const a = tau * hz * t;
    const env = sustain
      ? (1 - Math.exp(-3 * t)) * Math.exp(-0.45 * t)
      : (1 - Math.exp(-85 * t)) * Math.exp(-1.32 * t);
    const v =
      gain *
      env *
      (Math.sin(a + 0.045 * Math.sin(20 * t)) +
        Math.sin(2.004 * a) * 0.28 +
        Math.sin(3.017 * a) * 0.11 +
        Math.sin(a * 5.38) * 0.16 * Math.exp(-7 * t));
    stems[2 * i] += v * (1 - pan);
    stems[2 * i + 1] += v * (1 + pan);
  }
}
for (const [at, bass, notes] of [
  [0, 38, [69, 76, 77, 64, 69, 74]],
  [5, 34, [65, 72, 76, 62, 69, 72]],
  [10, 38, [69, 74, 81, 65, 64, 62]],
]) {
  play(at, bass, 0.16, 0, true);
  play(at, bass + 19, 0.034, 0.25, true);
  play(at + 0.25, bass + 24, 0.04, -0.3, true);
  notes.forEach((note, i) =>
    play(
      at + [0, 0.5, 1.25, 2.5, 3.25, 3.75][i],
      note,
      i === 0 || i === 3 ? 0.108 : 0.058,
      i % 2 ? -0.24 : 0.3,
    ),
  );
}
const bytes = Buffer.alloc(44 + 4 * length);
bytes.write("RIFF");
bytes.writeUInt32LE(bytes.length - 8, 4);
bytes.write("WAVEfmt ", 8);
bytes.writeUInt32LE(16, 16);
bytes.writeUInt16LE(1, 20);
bytes.writeUInt16LE(2, 22);
bytes.writeUInt32LE(rate, 24);
bytes.writeUInt32LE(rate * 4, 28);
bytes.writeUInt16LE(4, 32);
bytes.writeUInt16LE(16, 34);
bytes.write("data", 36);
bytes.writeUInt32LE(length * 4, 40);
for (let i = 0; i < stems.length; i++) {
  for (const delay of [11971, 18371, 26113]) {
    const j = i - delay * 2;
    if (j >= 0) stems[i] += 0.16 * stems[j ^ 1];
  }
  bytes.writeInt16LE(Math.round(32767 * Math.tanh(stems[i])), 44 + 2 * i);
}
writeFileSync("assets/music.wav", bytes, { flag: "wx" });
