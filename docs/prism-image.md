# Local photo processing

The image component uses Sharp 0.35.5 and libvips 8.18.7. The [native distribution](prism-platforms.md) targets macOS, glibc Linux and Windows with Node 24. The checkout instructions below use macOS arm64. It does not use a browser, FFmpeg or a remote API. The component is separate from the small runtime. Review the [Sharp native requirements](https://sharp.pixelplumbing.com/install/) and [Node add-on permission](https://nodejs.org/api/cli.html#--allow-addons) before enabling it. The native code is trusted. The Node permissions model is not a native sandbox.

From a prepared fork checkout with the locked dependencies installed, choose a fresh directory for the candidate.

```sh
export PRISM_TEST_IMAGE="$(mktemp -d)/image"
node image/build.mjs "$PRISM_TEST_IMAGE"
node --import ./packages/producer/scripts/no-network.mjs --test image/*.test.mjs
```

Check the manifest against the release pin on every launch. The worker needs only its component, an isolated temporary home and a local project with approved assets. The development builder has no publish step. It embeds a fixed loader for the pinned native binding, retains JavaScript notices and records the dynamic library inventory. Complete the LGPL and transitive source review before distribution.

## Agent operations

Negotiate protocol 1 as described in the runtime contract. The following JSON lines illustrate the two operations. Substitute the current project revision and declared IDs. Keep the edit recipe with the receipt to repeat the operation.

```jsonl
{"id":"a","protocol":1,"op":"image.inspect","params":{"base":"REVISION","asset":"photo"}}
{"id":"b","protocol":1,"op":"image.edit","params":{"base":"REVISION","asset":"photo","mask":"alpha","recipe":{"crop":{"left":0,"top":0,"width":600,"height":750},"resize":{"width":1080,"height":1350},"adjust":{"exposure":0.2,"grain":0.05,"seed":42},"export":{"format":"webp","lossless":true}}}}
```

Inspect reports visible width and height, encoded dimensions, EXIF orientation, original color space, channel depth, alpha coverage counts, alpha-weighted mean sRGB, metadata categories, bytes and SHA-256. Private tag values stay local to the decoder. Static raster input is limited to PNG, JPEG or WebP up to 64 MiB, 16,384 per side and 16,777,216 total pixels. Keep document sources under assets. Revoked sources, stale revisions and changed digests fail before processing.

The edit order is fixed. Omit unneeded steps.

1. Honor EXIF orientation, convert to sRGB and multiply optional supplied alpha at the oriented source size. A plain opaque grayscale image cannot describe a cutout through its RGB channels.
2. Crop by whole pixels using left, top, width and height. Coordinates start at the upper left of the oriented image. Invalid crop errors include the available dimensions.
3. Rectify perspective using four clockwise source pixel centers from top left in the cropped space. Pass `{"points":[[12,0],[189,5],[199,99],[0,98]],"width":200,"height":100}`. Both output sides must be at least two pixels. Reject crossed and degenerate quadrilaterals.
4. Mirror horizontally or vertically with `horizontal` or `vertical`. Rotate clockwise in degrees from −360 to 360. Resize to width and height with fit set to contain (default, transparent padding), cover (center crop) or fill.
5. Apply adjust values. Exposure ranges from −4 to 4 stops. Temperature ranges from −1 to 1. Contrast and saturation use multipliers from 0 to 3. Vignette and grain range from 0 to 1. Positive grain requires an unsigned 32-bit seed. Blur and sharpen are optional sigma values from 0.3 to 50 and 0.3 to 10 respectively.
6. Export to png with compression 0–9, jpeg with quality 1–100 and an optional six-digit hex matte (default white), or webp with quality 1–100 or lossless true. Quality defaults to 90. Metadata policy is strip. [Sharp strips metadata by default](https://sharp.pixelplumbing.com/api-output/). The worker decodes each export before publishing it.

The result includes the source, mask and recipe digests and a relative output path in renders. A second export of the same request fails with output_exists. Direct edits of a locked foreground or its mask are refused. Export a separate background and keep the approved foreground in the composition.

## Optional subject extraction

The regular image component handles existing alpha masks. It contains no ONNX Runtime or model. The two optional workers accept only image.cutout with base, asset and subject. A successful response describes a separate draft alpha PNG with coverage, source and model digests and review_required true. Check the edges before importing the mask. The source remains untouched. Remote reconstruction is a separate host operation with an authorized quote.

| Subject | Evaluation file | Bytes | Intended input |
| --- | --- | ---: | --- |
| portrait | [u2net_human_seg.onnx](https://github.com/danielgatis/rembg/blob/main/rembg/sessions/u2net_human_seg.py) | 175,997,641 | A photograph of a person |
| product | [u2netp.onnx](https://github.com/danielgatis/rembg/blob/main/rembg/sessions/u2netp.py) | 4,574,861 | One distinct foreground object against a simple backdrop |

These are separate opt-in development components. Each includes its own native dependencies for independent rollback and removal. Neither has permission to download anything. The operator must supply the corresponding file from the [rembg release](https://github.com/danielgatis/rembg/releases/tag/v0.0.0), verify [the pins](../image/models.json) and confirm rights for the intended use before setup. See [the original U²-Net work](https://github.com/xuebinqin/U-2-Net), its [source license](https://github.com/xuebinqin/U-2-Net/blob/master/LICENSE), [rembg](https://github.com/danielgatis/rembg) and [ONNX Runtime](https://github.com/microsoft/onnxruntime/blob/v1.21.1/LICENSE). Source licenses alone do not establish redistribution rights for weights, datasets or customer images. Weights and evaluation photos stay out of version control and public releases pending review.

The portrait worker expects a human photograph. A stylized illustration failed the center coverage test. Fine hair can be lost. Product inference estimates salience and cannot determine the intended subject, distinguish a label from similar surroundings, recover glass transparency or guarantee preservation of a shadow. These subject choices are supplied by the caller. Use an approved mask for ambiguous images. Mismatched workers and missing weights fail with a remedy and zero remote calls.

For optional evaluations set WEIGHTS to a private directory containing the approved files and PRISM_TEST_PHOTO to the [scikit-image 0.24.0 astronaut fixture](https://raw.githubusercontent.com/scikit-image/scikit-image/v0.24.0/skimage/data/astronaut.png) described in the [public-domain dataset notes](https://scikit-image.org/docs/stable/api/skimage.data.html#skimage.data.astronaut). The test checks the upstream hash. Use a new directory for each candidate.

```sh
export PRISM_TEST_PRODUCT="$(mktemp -d)/product"
export PRISM_TEST_PORTRAIT="$(mktemp -d)/portrait"
node image/build.mjs "$PRISM_TEST_PRODUCT" product "$WEIGHTS/u2netp.onnx"
node image/build.mjs "$PRISM_TEST_PORTRAIT" portrait "$WEIGHTS/u2net_human_seg.onnx"
node --import ./packages/producer/scripts/no-network.mjs --test image/*.test.mjs
```

Check the published release manifest independently before any installation. The setup command takes component name, directory and reviewed manifest SHA-256. Use `prism plan product DIRECTORY SHA256` for the itemized preview, `prism setup product DIRECTORY SHA256` for activation, and `prism remove product` for removal. Use portrait for a person. None of these candidates has been published.
