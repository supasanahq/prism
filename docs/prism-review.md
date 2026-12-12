# Local review protocol

The optional renderer exposes two offline operations. Supply the active revision as base. Point asset fields at previously imported project IDs. The worker accepts no external URLs or arbitrary filenames. Each operation reports `execution: "local"`, zero USD, no uploads and unassessed creative intent. A successful measurement can still report failures or warnings.

## Technical checks

```json
{"op":"review.check","id":"levels","protocol":1,"params":{"base":"REVISION","asset":"mix","expect":{"audio":true,"duration_ms":15000,"speech":[{"start_ms":300,"end_ms":1200}]}}}
```

Measured files support PNG, JPEG, WebP, MP4, MOV, WebM, WAV or MP3. Use a single picture and/or sound stream, up to 5 minutes, with a frame size up to 16 megapixels. Pinned FFprobe reads stream metadata and pinned FFmpeg decodes staged media using explicit demuxers. Audio analysis uses mono or stereo floating point at 48 kHz.

- Expect exact width, height, format, video and audio presence and first-picture transparency. A still has no motion stream. Any alpha below 255 counts as transparency. Aspect has absolute tolerance 0.001, fps 0.01 and duration_ms 25 ms.
- The clipping warning counts samples reaching 0.9999 of digital full scale. It reports the first affected millisecond. Peaks alone cannot prove distortion.
- Speech intervals use integer milliseconds. Consecutive 100 ms RMS windows below −50 dBFS for 300 ms or the full requested interval if shorter flag silence. An audible score can mask missing speech. Analyze the isolated narration as well as the mix.
- Add a named output and optional frame indices to inspect the actual project layout. The renderer loads declared font bytes, checks text fit and marked safe areas, verifies cue timing against narration and compares subtitles to measured duration when supplied. Font readiness does not establish glyph coverage.
- The adapter hides each visible title, samples 15 points of the rendered background and uses the fork's contrast calculation. Minimum ratios are 3 for text at least 24 CSS pixels and 4.5 for smaller text. Low or uncertain contrast is a warning. A sample grid cannot certify accessibility. Only requested frames are inspected. Review all failures, incomplete layouts and truncated reports. At most 256 individual checks are returned.

## Frame evidence

```json
{"op":"review.frames","id":"label","protocol":1,"params":{"base":"REVISION","asset":"candidate","reference":"original","mask":"label","frames":[41,42,43],"threshold":0,"sheet":true}}
```

Choose up to 24 increasing zero-based frame numbers. Stills use frame zero. The [FFmpeg select filter](https://ffmpeg.org/ffmpeg-filters.html#select_002c-aselect) decodes pictures by index. Timestamps come from sorted presentation times. A video reference must match each selected time within 1 ms. A still reference stays fixed. All inputs must match in dimensions. The optional region uses integer x, y, width and height in output pixels. Only mask alpha 255 is protected. An empty protected region is an error.

A change is any RGBA channel difference larger than the chosen threshold (0–254). Use zero for identical lossless sources. Calibrate lossy exports separately. A failure includes changed and tested pixel counts, maximum channel difference and the smallest enclosing rectangle. Digests identify both sources and each decoded sample. A sheet can also be requested without comparison. Only an explicit sheet request writes a content-addressed PNG under renders. Never infer creative approval or initiate generation from a comparison.
