# Adjust one region of a photo

Darken the blue fabric on a bag while keeping the printed logo intact. Use a selection for the fabric and protect the logo with a separate lock. You can revise the color or turn the change off without cutting a hole in the photo. The adjustment runs offline.

## Developers

Send an `image.still` request with the `adjust` action. Serialize each request on one line. The example is expanded for readability. Replace `REV` with the current project revision and use registered asset IDs. The source must be editable. The source and both masks need the same dimensions after orientation. Here, pure blue changes from RGB (0, 0, 255) to (0, 0, 153) in fully selected, unlocked pixels.

```json
{
  "id": "blue-bag",
  "protocol": 1,
  "op": "image.still",
  "params": {
    "base": "REV",
    "asset": "bag",
    "action": "adjust",
    "lock": "logo",
    "stack": [
      {
        "id": "deepen",
        "mask": "fabric",
        "enabled": true,
        "opacity": 1,
        "hsl": { "center": 240, "width": 45, "lightness": -0.2 }
      }
    ]
  }
}
```

Keep the original asset and ordered stack with the edit. To bypass this adjustment, set `enabled` to `false` and replay the stack against the original. Reordering also starts from the original. An empty stack preserves its decoded appearance.

### Adjustment controls

Supply up to 32 entries. Each requires a unique `id` of 1–64 lowercase letters, digits, underscores or hyphens starting with a letter. Disabled entries are still validated. Each entry can combine the following controls.

| Field | Meaning |
| --- | --- |
| `mask` | Selection asset ID. Defaults to the request mask or the whole image if neither is supplied. |
| `enabled`, `opacity` | Boolean defaulting to true and adjustment strength from 0 to 1, defaulting to 1. |
| `exposure`, `temperature` | −4 to 4 stops and −1 to 1 warmth, both neutral at 0. |
| `curve` | 2–32 normalized [input, output] pairs. Input must increase strictly from 0 to 1. Output can rise or fall within [0, 1]. |
| `shadows`, `highlights` | Each −1 to 1, neutral at 0. Positive values lift the corresponding tones. |
| `hsl` | Hue range with required `center` (0–360°) and `width` (1–180° **on each side**). Optional `hue` shift (−180 to 180°), `saturation` and `lightness` offsets (−1 to 1) default to 0. |

### Processing order

1. Apply exposure and temperature with the [local photo controls](prism-image.md). The linear RGB gains are 2 raised to the exposure in stops, multiplied by 1 + 0.25 × temperature for red and 1 − 0.25 × temperature for blue. Encode to 8-bit sRGB.
2. Linearly interpolate the master curve per normalized sRGB channel. For example, `[[0,0],[0.5,0.25],[1,1]]` darkens midtones.
3. For luma `Y = 0.2126R + 0.7152G + 0.0722B`, add `0.35 × (shadows × (1 − S(Y / 0.65)) + highlights × S((Y − 0.35) / 0.65))` to each channel and clamp. Here `S(t) = t²(3 − 2t)` after clamping t to [0, 1].
4. Use [CSS Color 4 HSL in sRGB](https://www.w3.org/TR/css-color-4/#hsl-to-rgb). Weight each offset by `1 − S(shortest angular distance / width)`. The influence tapers to zero at the range boundary and wraps through red. Grays have no target hue. Clamp saturation and lightness to [0, 1].
5. Blend the result into the previous sRGB pixel by opacity times selection alpha, rounding to 8 bits after each entry. Preserve source alpha throughout. Skip fully transparent source pixels and every pixel with nonzero lock alpha.

### Check the result

Compare edges at actual size, especially around the lock. A black or white RGB mask with fully opaque alpha selects every pixel. Supply coverage in the alpha channel. If an adjustment has no visible effect, check its enabled state, opacity, hue range and the lock. The [numeric tests](../image/grade.test.mjs) demonstrate the expected output for colors, fractional masks and reordered entries.
