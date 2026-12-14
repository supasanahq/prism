import { decode } from "./photo.mjs";
import { check, fields } from "./geometry.mjs";
import { still } from "./still.mjs";
import { grade, validateGrade } from "./grade.mjs";

const selection = ["mask", "lock"];
const patch = [...selection, "candidate", "redraw"];
const options = {
  select: [
    ...selection,
    "other",
    "shape",
    "mode",
    "combine",
    "invert",
    "expand",
    "contract",
    "feather",
  ],
  cutout: ["mask"],
  composite: patch,
  adjust: [...selection, "stack"],
  preview: ["mask", "candidate", "view", "region", "maxSide"],
  compare: patch,
  "provider-mask": selection,
  prepare: [],
};

export const editorInput = {
  base: "sha256",
  asset: "project raster ID",
  action: Object.keys(options).join(" | "),
  mask: "optional selection asset ID (alpha selects edited pixels)",
  other: "optional second selection asset ID",
  lock: "optional protection asset ID (nonzero alpha locks pixels)",
  candidate: "replacement or background asset ID",
  redraw: "explicit true only for unmasked, unlocked composite or comparison",
  shape: "rect or ellipse with kind,x,y,width,height in oriented pixels",
  mode: "alpha | gray",
  combine: "add | subtract | intersect",
  invert: "boolean",
  expand: "0..256 pixels",
  contract: "0..256 pixels",
  feather: "0..256 pixels",
  view: "original | overlay | checker | light | dark | seam | background",
  region: "x,y,width,height within the oriented source",
  maxSide: "1..16384 pixels",
  stack: "array of 0..32 named adjustments, optionally masked by asset ID",
};

const references = ["mask", "other", "lock", "candidate"];

// Resolve all inputs before staging. No path, URL or unregistered artifact can
// enter the worker through a selection or an individual adjustment.
export function editorRequest(params) {
  const { action, asset, mask, lock, candidate, redraw } = params;
  check(typeof action === "string" && Object.hasOwn(options, action), "action", editorInput.action);
  fields(params, ["asset", "base", "action", ...options[action]], "params");
  if (action === "composite" || action === "compare") {
    check(candidate !== undefined, "candidate", "Supply the aligned replacement.");
    check(
      (mask !== undefined && (redraw === undefined || redraw === false)) ||
        (redraw === true && mask === undefined && lock === undefined),
      "redraw",
      "Supply a selection, or explicitly authorize full redraw without a mask or lock.",
    );
  }
  if (action === "cutout" || action === "provider-mask") {
    check(mask !== undefined, "mask", "Choose an approved selection.");
  }
  const ids = new Map([[asset, "asset"]]);
  for (const key of references) {
    if (params[key] !== undefined) ids.set(params[key], key);
  }
  const recipe = { op: action };
  for (const key of options[action]) {
    if (params[key] !== undefined && !references.includes(key) && key !== "stack") {
      recipe[key] = params[key];
    }
  }
  let stack,
    masks = [];
  if (action === "adjust") {
    validateGrade(params.stack);
    stack = params.stack.map((item) =>
      item.mask === undefined && mask !== undefined ? { ...item, mask } : item,
    );
    masks = validateGrade(stack);
    for (const id of masks) ids.set(id, "stack.mask");
  }
  return { ids, recipe, stack, masks };
}

export async function renderEditor(params, request, files, read) {
  const { recipe, stack, masks } = request;
  const { image: source } = await decode(await read(params.asset));
  const inputs = {};
  const provenance = {};

  async function input(id, field) {
    const { image, meta } = await decode(await read(id), field);
    check(
      image.width === source.width && image.height === source.height,
      field,
      "Align this asset to the oriented source dimensions.",
      "dimension_mismatch",
    );
    if (field !== "candidate" && !(field === "mask" && recipe.mode === "gray")) {
      check(meta.hasAlpha, field, "Use a mask with an alpha channel.", "invalid_mask");
    }
    return image;
  }

  for (const key of references) {
    const id = params[key];
    if (id === undefined) continue;
    provenance[key + "_sha256"] = files.get(id).sha256;
    if (key !== "mask" || !stack) inputs[key] = await input(id, key);
  }
  let result;
  if (stack) {
    provenance.stack_masks = Object.fromEntries(masks.map((id) => [id, files.get(id).sha256]));
    // Grade rounds each step to RGBA8. Read one mask at a time rather
    // than retaining up to 32 decoded, full-resolution masks in memory.
    let adjusted = source;
    for (const step of stack) {
      const regions = step.mask ? { [step.mask]: await input(step.mask, "stack.mask") } : {};
      adjusted = grade(adjusted, [step], regions, inputs.lock);
    }
    result = await still(adjusted, { op: "prepare" });
  } else {
    result = await still(source, recipe, inputs);
  }
  return { ...result, report: { ...result.report, action: params.action, ...provenance } };
}
