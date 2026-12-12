import { readFile, lstat } from "node:fs/promises";
import sharp from "sharp";
import { InferenceSession, Tensor } from "onnxruntime-node";
import models from "./models.json" with { type: "json" };
import { decode, digest, inspectPhoto } from "./photo.mjs";
import { check } from "./geometry.mjs";
import { DocumentError } from "../runtime/src/document.mjs";

const plane = 320 * 320;
const mean = [0.485, 0.456, 0.406],
  std = [0.229, 0.224, 0.225];
const fallback =
  "Supply an approved alpha mask or select the matching optional model. Remote reconstruction requires a separate authorized quote.";

async function weights(subject) {
  const model = models[subject];
  const url = new URL("../weights/" + model.filename, import.meta.url);
  try {
    const stat = await lstat(url);
    check(stat.isFile() && stat.size === model.bytes, "subject", fallback, "weights_changed");
    const bytes = await readFile(url);
    check(digest(bytes) === model.sha256, "subject", fallback, "weights_changed");
    return bytes;
  } catch (e) {
    if (e instanceof DocumentError) throw e;
    throw new DocumentError("weights_missing", "subject", fallback);
  }
}

// The fork's portrait adapter and rembg normalize each resized RGB plane by
// the image peak before applying ImageNet statistics. Both pins use 320² NCHW.
async function infer(data, width, height, model, signal) {
  const rgb = await sharp(data, { raw: { width, height, channels: 4 } })
    .flatten({ background: "#ffffff" })
    .resize(320, 320, { fit: "fill", kernel: "lanczos3" })
    .raw()
    .toBuffer();
  let max = 0;
  for (const sample of rgb) max = Math.max(sample, max);
  check(max > 0, "asset", fallback, "indeterminate_mask");
  const input = new Float32Array(plane * 3);
  for (let i = 0; i < plane; i++)
    for (let c = 0; c < 3; c++) input[plane * c + i] = (rgb[i * 3 + c] / max - mean[c]) / std[c];
  signal.throwIfAborted();
  const session = await InferenceSession.create(model, {
    executionProviders: ["cpu"],
    intraOpNumThreads: 2,
  });
  try {
    const tensors = await session.run({
      [session.inputNames[0]]: new Tensor("float32", input, [1, 3, 320, 320]),
    });
    const values = tensors[session.outputNames[0]]?.data;
    check(values?.length === plane, "subject", fallback, "incompatible_model");
    let lo = Infinity,
      hi = -Infinity;
    for (const value of values) {
      lo = Math.min(lo, value);
      hi = Math.max(hi, value);
    }
    check(Number.isFinite(hi - lo) && hi - lo > 0.15, "asset", fallback, "indeterminate_mask");
    const soft = Buffer.alloc(plane);
    for (let i = 0; i < plane; i++) soft[i] = Math.round(((values[i] - lo) * 255) / (hi - lo));
    return await sharp(soft, { raw: { width: 320, height: 320, channels: 1 } })
      .resize(width, height, { fit: "fill", kernel: "lanczos3" })
      .toColourspace("b-w")
      .raw()
      .toBuffer();
  } finally {
    await session.release();
  }
}

export async function segment(bytes, subject, signal) {
  check(Object.hasOwn(models, subject), "subject", fallback, "unsupported_subject");
  const {
    image: { data, width, height },
  } = await decode(bytes);
  const model = await weights(subject);
  const alpha = await infer(data, width, height, model, signal);
  signal.throwIfAborted();
  check(
    alpha.length === width * height && alpha.some((n) => n < 32) && alpha.some((n) => n > 223),
    "asset",
    fallback,
    "indeterminate_mask",
  );
  // The mask is a separate draft. Multiplication with existing source alpha
  // happens once, when an agent explicitly reuses it on a layer.
  const mask = Buffer.alloc(alpha.length * 4, 255);
  for (let i = 0; i < alpha.length; i++) mask[i * 4 + 3] = alpha[i];
  const output = await sharp(mask, { raw: { width, height, channels: 4 } })
    .png()
    .toBuffer();
  return {
    output,
    report: {
      ...(await inspectPhoto(output)),
      kind: "alpha-mask",
      subject,
      model_sha256: models[subject].sha256,
      review_required: true,
    },
  };
}
