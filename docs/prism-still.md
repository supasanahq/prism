# Still image operations

A harness can submit `image.still` to the verified [photo worker](prism-image.md). Check `hello` first. Every action is deterministic, local, free, and returns a PNG receipt. Background removal by inference, object recognition, generating a replacement and changing the direction of light require separate Halleyfy jobs. The worker never transfers files or runs a model.

## Start with the oriented image

All examples below are protocol 1 requests. Substitute the current `project.inspect` revision for `REV`. All media references are declared project asset IDs. Use matching dimensions after EXIF orientation. Rectangles start at the upper left and use whole pixels. Images must fit the normal photo limits of 64 MiB per file, 16,384 pixels per side and 16,777,216 pixels total.

```jsonl
{"id":"a","protocol":1,"op":"image.still","params":{"base":"REV","asset":"bag","action":"preview","view":"original","maxSide":768}}
{"id":"b","protocol":1,"op":"image.still","params":{"base":"REV","asset":"bag","action":"select","shape":{"kind":"rect","x":160,"y":96,"width":200,"height":120}}}
```

Every receipt includes the source and recipe digests, oriented output dimensions, output digest, byte count and relative path under `renders/`. Repeating a still request reuses an existing regular file only if its bytes match. A conflicting file blocks the export. The operation never changes the project revision. Review the result, register it through the authorized host as a new project asset and inspect the new revision before using it as input. Keep the source, masks and edit instructions to reopen or revise the edit.

## Select and inspect

In this example, `silhouette` is a transparent result from a hosted cutout. The alpha channel describes coverage. To preserve an opening, subtract an ellipse from the selection. Save the resulting selection as `body`.

```jsonl
{"id":"c","protocol":1,"op":"image.still","params":{"base":"REV","asset":"bag","action":"select","mask":"silhouette","shape":{"kind":"ellipse","x":220,"y":130,"width":80,"height":56},"combine":"subtract","feather":1}}
{"id":"d","protocol":1,"op":"image.still","params":{"base":"REV","asset":"bag","action":"preview","mask":"body","view":"overlay","region":{"x":200,"y":110,"width":140,"height":120}}}
{"id":"e","protocol":1,"op":"image.still","params":{"base":"REV","asset":"bag","action":"preview","mask":"body","view":"background","candidate":"backdrop"}}
{"id":"f","protocol":1,"op":"image.still","params":{"base":"REV","asset":"bag","action":"cutout","mask":"body"}}
```

- A selection uses a shape (`rect` or `ellipse`), a mask or both. Use `mode:"gray"` only to import an opaque grayscale mask where white selects the edit. Use the resulting alpha mask for subsequent actions. Empty and full-frame selections are refused.
- With a primary mask, supply a shape or second mask (`other`) and `combine` set to `add`, `subtract` or `intersect`. Processing order is combine, `invert` (boolean), `expand`, `contract`, `feather` (each 0–256 pixels), then exclusion of every nonzero pixel in the optional `lock` mask.
- `preview` supports `original`, `overlay`, `light`, `dark`, `checker`, `background` and `seam`. Use a mask for the overlay, background and seam. Supply the intended background as `candidate` for the background view or the proposed composite for the seam view. Omit a mask for original. Use a region without resizing for exact edge checks. The optional `maxSide` ranges from 1 to 16,384 and never enlarges the cropped image.
- `cutout` retains source colors. It uses the smaller of source and selection alpha to avoid applying existing partial transparency twice. Approve an edge only after inspecting it on light, dark and intended backgrounds.

## Review a reconstruction

A marked selection indicates the pixels to edit. Pixels with zero alpha stay unchanged. Legacy campaign keep masks have the opposite meaning. Use `select` with `invert:true` to convert a keep mask before these operations. A separate lock always wins.

```jsonl
{"id":"g","protocol":1,"op":"image.still","params":{"base":"REV","asset":"bag","action":"prepare"}}
{"id":"h","protocol":1,"op":"image.still","params":{"base":"REV","asset":"bag","action":"provider-mask","mask":"sticker","lock":"logo"}}
{"id":"i","protocol":1,"op":"image.still","params":{"base":"REV","asset":"bag","action":"composite","mask":"sticker","lock":"logo","candidate":"replacement"}}
{"id":"j","protocol":1,"op":"image.still","params":{"base":"REV","asset":"bag","action":"compare","mask":"sticker","lock":"logo","candidate":"result"}}
```

`prepare` normalizes orientation and removes private metadata. `provider-mask` turns any selected coverage into white on black, excluding locks. The selection report includes bounds, fully selected, blended, protected and locked counts. Confirm proposed uploads, scope and spend before sending any prepared files through Halleyfy. Use a registered, aligned replacement in the same project.

`composite` copies the selected replacement into the source, blending partial coverage in premultiplied sRGB. It verifies the decoded lossless export before publication. `compare` produces a heatmap against a registered result. Red marks changed protected pixels. Cyan marks other changes. Inspect `comparison.passed`, `changed_protected_pixels`, `changed_pixels` and the bounds of protected changes. Full redraw requires explicit `redraw:true` without any mask or lock and offers no protected-pixel guarantee.

## Adjust selected colors

```jsonl
{"id":"k","protocol":1,"op":"image.still","params":{"base":"REV","asset":"bag","action":"adjust","mask":"body","lock":"logo","stack":[{"id":"tone","shadows":0.2},{"id":"blue","hsl":{"center":240,"width":45,"lightness":-0.1}}]}}
```

The [adjustment stack](prism-grade.md) runs in order. An adjustment may override the default mask using its own registered mask ID. Locks apply throughout. Receipts identify the masks by digest. Replay the stack against the original to disable or reorder entries. Locked layers and their masks cannot be targets for adjustment, compositing or cutout.
