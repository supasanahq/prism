# Orée • one product, two formats

A local agent can use the same approved product in a 1080 × 1350 poster and a 15-second 1080 × 1920 spot. The recipe produces three editable shots, timed English cues and a separate 9:16 still at frame 360. Lighting moves behind the protected bottle. Each shot starts at the first note of a five-second phrase. The alternate brief changes the closing headline to French, reduces the monogram size and lowers only the music by 6 dB.

## Prepare a trusted project

Use the [renderer setup](../../docs/prism-renderer.md) and a matching protocol host. Build the core first. The example uses the repository's existing Sharp dependency, Node 24, the checked core, a pinned Chromium shell and local FFmpeg and FFprobe. No example installs software. Prepare everything before going offline.

Set PRISM to this repository's absolute path and work in a new project directory. Keep code outside the project. Run only the reviewed scripts from PRISM, never scripts delivered in a media pack.

1. Place an approved 2:3 portrait packshot in `assets/product.png`. Use a straight-on bottle with a small transparent margin represented in the separate `assets/mask.png`. The latter needs an alpha channel and exactly the same dimensions. Apply coverage once. The sample expects the source's RGB data to be opaque.
2. Supply `assets/cormorant.ttf` and `assets/geist.ttf` plus their license texts. See [Cormorant Garamond](https://github.com/google/fonts/tree/main/ofl/cormorantgaramond) and [Geist](https://github.com/google/fonts/tree/main/ofl/geist).
3. Supply original or licensed narration as `assets/line-0.wav`, `line-1.wav` and `line-2.wav`. Each starts one second into its shot and has a 3.2-second slot. The reference files last 2.700, 2.825 and 2.200 seconds. See the copy in brief.mjs. Update cue times for a different performance. The reference used a synthetic [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) reading prepared before the edit.
4. Either supply the remaining approved assets or generate the original light plates and instrumental bed using the commands below. The music master is stereo PCM at 48 kHz. Keep the original SVG monogram unless the brief supplies another mark.

```sh
DEMO="$PRISM/examples/prism-perfume"
cp -n "$DEMO/mark.svg" assets/mark.svg
node "$DEMO/studio.mjs"
node "$DEMO/music.mjs"
```

Record the twelve approved assets as an array in approved.json. Review each digest, use and permission. Set redistribute to true only where the license permits this specific handoff. The recipe never grants rights or selects an unlisted file. A sample record follows.

```json
{"path":"assets/product.png","sha256":"<reviewed lowercase digest>","rights":"local-only","redistribute":false,"attribution":"Approved local packshot, with source and date"}
```

## Execute in an agent harness

Disconnect the prepared test environment. Start a fresh session with no tokens. Capture connection attempts and writes outside the project. Keep the monitored environment separate from setup. Working from the project root, generate the two inputs.

```sh
mkdir inputs receipts
node "$DEMO/brief.mjs" > inputs/project.json
node "$DEMO/brief.mjs" revise > inputs/revise.json
```

Use the [project contract](../../runtime/contracts/projects.md). These are protocol operations. Supply the actual JSON values and preserve all results individually under receipts. Require local execution, zero charge and no uploads.

| Operation | Parameters | Result file |
| --- | --- | --- |
| project.init | document from inputs/project.json | initial.json |
| project.validate | empty object | validate.json |
| project.inspect | empty object | inspect.json |
| snapshot | base revision and output poster | poster.json |
| snapshot | same base and output frame | frame.json |
| render | same base and output reel | reel.json |
| project.export | same base, if permitted | export.json |
| project.edit | same base and edits from inputs/revise.json | revision.json |

Repeat validation, inspection, both snapshots, motion and authorized export with the revision from project.edit. Prefix those result files with `revised-`. Retain the media under renders and keep attribution and license texts with the editable package. Reopen a copy of the first package, replay the edits, then restore the first revision. The first digest and all source hashes must match.

## Verify the actual outputs

The receipt checker uses the pinned browser and core. Use the same values for PRISM_TEST_BROWSER, PRISM_TEST_BROWSER_SHA256, PRISM_CORE_SHA256, PRISM_FFMPEG and PRISM_FFMPEG_SHA256 as the test build. Set FONTCONFIG_PATH to a trusted [Fontconfig directory](https://sharp.pixelplumbing.com/install/) if your installation requires one for the contact sheet labels.

```sh
node --import "$PRISM/node_modules/tsx/dist/loader.mjs" --import "$PRISM/packages/producer/scripts/no-network.mjs" "$DEMO/compare.mjs" > receipts/pixels.json
node "$DEMO/sheet.mjs" > receipts/decoded.json
```

Compare rerendered PNG digests with the actual pre-encode frame receipts. The checker isolates the masked product at its original transform without the shadow, erodes the opaque region by four pixels and compares RGB and alpha at every remaining pixel. It covers the poster and frames 0, 60, 149, 150, 210, 299, 300, 360 and 449 in each revision. This test samples the cut boundaries, settled headlines and end. It does not claim to measure every frame.

The two contact sheets come from decoded MP4s. Labels use minutes, seconds and frame number within the second, followed by the absolute index. Inspect the label, monogram and copy. Verify the three WebVTT cues against playback. Check the music change in the decoded intervals from 0.1 to 0.8 seconds into each shot, before narration. A matching compressed pixel hash is never required. Review connection and filesystem monitoring independently of these content checks.
