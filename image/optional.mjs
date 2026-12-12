import { DocumentError } from "../runtime/src/document.mjs";
// The default worker never loads ONNX or searches the machine for weights.
export const component = "image";
export async function segment() {
  throw new DocumentError(
    "weights_missing",
    "subject",
    "Supply an approved alpha mask or install the matching optional component. Remote reconstruction requires a separate authorized quote.",
  );
}
