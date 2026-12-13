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

## Hand an approved proof to a reviewer

The optional renderer includes a read-only reviewer. Its transport uses the fork's Studio time and frame functions. It serves rendered PNG, WebM and MP4 bytes, never project code or a file browser. Use a browser with the relevant codecs. [Chromium documents differences in MP4 support](https://www.chromium.org/audio-video/).

From the project directory, start the verified `bin/reviewer.mjs` with Node's permission model. Grant read access to the physical component and project paths only. Send one JSON object on stdin and close stdin. Use the current project revision and the matching file digest from a render receipt. Optionally add an earlier revision of the same output.

```json
{
  "base": "CURRENT_REVISION_SHA256",
  "output": "reel",
  "sha256": "CURRENT_RENDER_SHA256",
  "compare": {
    "revision": "EARLIER_REVISION_SHA256",
    "sha256": "EARLIER_RENDER_SHA256"
  }
}
```

Files must be regular unlinked files under `renders/` with matching digests, up to 128 MiB each. Both versions must match dimensions, frame count, frame rate and poster frame if applicable. An additional output needs its own session.

1. Give the local reviewer the temporary URL in the ready event. Treat the entire link as a secret. Do not retain it in logs or project files. A [fragment](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Fragment) carries the credential, which the page removes from the address bar. Only the exact loopback host can serve the page. Media and notes require the credential. The server rejects foreign origins.
2. Select **Compare**, then select the revision to annotate. Sound starts muted. Use Play or Space outside controls, scrub with the slider or step with Left and Right. Tab to Layer and choose the visible layer. Adding a comment holds the selected frame and revision until the draft is added or cleared. Use the note link to revisit that frame.
3. **Export JSON** downloads a local copy. **Finish review** returns the same validated notes on stdout and stops listening. Do this before closing the tab. Reloading or closing a tab loses unsent notes. Interrupt the host to stop early. Unfinished sessions expire after 15 minutes. [Node's server close sequence](https://nodejs.org/api/http.html#servercloseallconnections) also terminates remaining connections.

The closed event contains a reason and a version 1 `prism.feedback` object. Each comment records the exact revision and output SHA-256, zero-based frame number, rounded time in milliseconds, nullable layer ID and plain text. The server computes time and digest and validates visible layer membership. Up to 100 comments of 1,000 characters are supported. Treat text as untrusted reviewer input. There are no actions, uploads or charges. The agent checks the current revision, decides which notes to address and makes any authorized edits separately.

Run `node --import tsx --test reviewer/*.test.mjs` with the renderer test environment. The loopback test needs an actual listener, so run it separately from the producer DNS guard. For a two-revision campaign fixture with a reel and poster set `PRISM_REVIEW_PROJECT` and `PRISM_REVIEW_CHROME`. The optional `PRISM_REVIEW_CAPTURE` directory receives desktop and narrow screenshots and the downloaded feedback.

## Prism Studio

The Halleyfy CLI bundles the local companion from `reviewer/studio`. It reuses Studio's ruler, frame conversion, preview zoom and pan logic. The host supplies only named properties and digest-checked proof bytes. No project HTML, media paths or scripts enter the page. A helper can scrub, jump to a note, compare revisions and drag a region on an output. Region coordinates use output pixels at the selected frame. The CLI must allow editing explicitly before the inspector can submit named edits through the runtime. Only the runtime can save or restore the project. Edits use the current base hash and preserve history. Refresh checks draft fields against the new revision. A conflict requires discarding the draft before another save.
