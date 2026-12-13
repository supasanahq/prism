# Offline browser adapter

The optional source adapter lives in `renderer/`. It requires the fork's pinned build dependencies and a separately verified Chrome headless shell. No browser, Puppeteer or native binary is in the bootstrap archive. Distribution of these components requires its own inventory, license and compatibility checks.

For [other platforms](prism-platforms.md) use the matching executable hashes in distribution/tools.json. Run the following example from a built checkout on macOS arm64 with a trusted browser path and independently reviewed SHA-256.

```sh
export PRISM_TEST_BROWSER=/absolute/path/to/chrome-headless-shell
export PRISM_TEST_BROWSER_SHA256="$REVIEWED_BROWSER_DIGEST"
export PRISM_CORE_SHA256="$REVIEWED_CORE_DIGEST"
export PRISM_FFMPEG=/absolute/path/to/ffmpeg
export PRISM_FFMPEG_SHA256="$REVIEWED_FFMPEG_DIGEST"
export PRISM_FFPROBE=/absolute/path/to/ffprobe
export PRISM_FFPROBE_SHA256="$REVIEWED_FFPROBE_DIGEST"
node --import tsx --import ./packages/producer/scripts/no-network.mjs --test renderer/*.test.mjs
```

The host supplies the browser configuration. The project supplies only data. The renderer copies approved, digest-checked assets to a temporary directory, verifies the browser binary, uses an empty profile and passes an explicit environment containing only stage paths, time zone, language and tracking opt-out. It uses a [pipe and cancellation signal](https://pptr.dev/api/puppeteer.launchoptions), [offline mode](https://pptr.dev/api/puppeteer.page.setofflinemode), a [deny-by-default content policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/default-src) and [request interception](https://pptr.dev/guides/network-interception). Only validated, bounded media data URLs enter the document. No remote debugger socket, local web server, credential proxy or direct filesystem URLs are required. The adapter rejects extra targets, navigation, external requests and browser log errors. [Blink labels blocked local resources as JavaScript errors](https://github.com/chromium/chromium/blob/main/third_party/blink/renderer/core/loader/base_fetch_context.cc).

The browser callback belongs to the trusted adapter. Never accept it, launch arguments or the executable pin from project input. Project HTML, scripts and archives are unsupported here. The data URL limit is 32 MiB per supported image or font. Video streaming and native decoders need separate bounds and evidence. These tests monitor page events and protect Node fetch and DNS in the test lane. A production offline campaign also requires host-level monitoring.

## The shared frame adapter

`renderer/scene.mjs` compiles the declarative layers to timed clips and runs the fork's static HTML linter before opening a page. It loads only the digest-verified `packages/core/dist/hyperframe.runtime.iife.js` through the browser control pipe. The fork's player seeks to the exact frame time and awaits pending work. The adapter evaluates keyframes against the integer index and measures the visible layer bounds. Media enters through the staged data URL loader, type through the pinned font loader and copy through textContent. A natural-height child supplies the line count independently of the layer's assigned height.

`renderer/export.mjs` captures the selected frame or sequence with that same adapter. It uses the engine's H.264 argument builder, a private frame directory, [FFmpeg file-only inputs](https://ffmpeg.org/ffmpeg-protocols.html#Protocol-Options) and a restricted environment. FFprobe decodes and counts frames before a new file can be linked into renders. Each named pre-encode frame has a digest and measured bounds. Compare the still digest to that evidence, since decoded H.264 pixels are lossy. Existing targets are preserved. Cancellation before publication removes the stage. Disk staging is capped at 2 GiB of PNGs and the final artifact at 512 MiB.

This checkout supports rectangles, type, local still images, position, scale, rotation, opacity, poster states and silent H.264. Unsupported tracks and masked or moving footage are refused. The checks include invalid HTML, changed core code, overflow, inert text that resembles HTML, cancellation, a redirected output and repeated seeks.

## Staging the renderer for integration

Use the trusted pins above, then run `node renderer/build.mjs NEW_DIRECTORY`. The output is a local development component for the current platform with its own manifest hash. Run `PRISM_TEST_RENDERER=NEW_DIRECTORY node --test renderer/worker.test.mjs` to verify the unpacked stream endpoint. Check the inventory, the dependency assessment for the core runtime and the native tools separately before any distribution. The build reads the installed project packages. It never obtains a browser or executable.

Hosts negotiate protocol 1 with the verified renderer entry point over pipes. The host passes verified absolute executable paths in browser, ffmpeg and ffprobe order. These are configuration outside the request. The worker accepts `snapshot` for named PNG outputs and `render` for named MP4 outputs. Both require the current project digest in `base` and the output ID in `output`. The terminal receipt includes zero cost, output dimensions, relative filename, named frame digests, browser observations and the decoded stream when applicable. A manifest hash authenticates this worker and its tool pins. The platform and permission scope must be reviewed before launch.

The adapter replaces Puppeteer's browser download transport with a refusal and uses [ws's optional native module switches](https://github.com/websockets/ws#opt-in-for-performance). Linkedom uses its existing canvas shim. The build pins the fork engine version for the encoder provenance tag instead of searching parent packages at runtime. The [boolbase ISC license](https://github.com/fb55/boolbase/blob/master/LICENSE) is retained locally because the module's distribution omits it. The renderer is not a general script sandbox. Keep untrusted HTML and executable inputs disabled.

## Layer effects

A rectangle can have a gradient from its fill to a second color with an angle in degrees. Place a blend on the containing clip and opacity on the animated layer. The [CSS mask](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/mask-image) uses alpha only and shares the decoded source bounds and focal crop. The source and mask must have identical oriented dimensions. A shadow takes x, y, blur and color. The reflection below a still takes opacity, gap and a fade fraction. Text uses tracking in em, explicit breaks, maxLines and optional minFontSize in pixels. Overflow below the minimum fails preflight.

Keep the locked image above the edited plate. Protected pictures use normal blending and full opacity. A protected mask or asset cannot be the target of an image edit. Compare the rendered opaque interior before encoding, especially when adding another layer above the subject. A lock prevents direct changes to that layer. It does not prevent changes elsewhere in a project from covering it.

## Motion editing

Timeline coordinates use project frames, with an inclusive start and exclusive end. The timeline in the validation result lists frame rate, duration in seconds, clip spans and overlap lengths. A scene starting at frame 120 with a 30-frame crossfade overlaps a first scene ending at 150. Two five-second scenes therefore finish at frame 270 at 30 fps. A hard cut at 150 switches pictures between 149 and 150. Prism crossfades complete scene groups using [plus-lighter compositing](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/mix-blend-mode).

Set a video layer's trim to an in-point measured in project frames. A speed of 0.5 advances the source by half a project frame per output frame. The adapter indexes presentation timestamps with [FFprobe](https://ffmpeg.org/ffprobe.html#Main-options), seeks with [FFmpeg](https://ffmpeg.org/ffmpeg.html#Main-options) and decodes the chosen picture to a PNG. It reads staged MOV, MP4 and WebM files using explicit demuxers, with external MOV references disabled. Source video sound is opt-in as an audio track. Footage needs the two verified tools for snapshots too. A short source fails before capture. The initial CPU implementation favors independent frame access and uses a one-picture cache. Long compressed clips can be slow.

```sh
prism project.split '{"base":"REVISION","layer":"intro","frame":75,"right":"detail"}'
prism project.validate
```

Choose the split before animating. Splitting a locked or already keyed clip is refused. The new clip can be independently trimmed or retimed with project.edit. Use a scene camera array for x, y, scale and rotation keys. The camera scales about the center and translates in canvas pixels. All layers can animate those four properties plus opacity subject to foreground locks. The key on the left controls interpolation with linear, in, out, in-out or hold. A layer variant can explicitly reframe an output. A grade on an unlocked video or image accepts brightness, contrast and saturation multipliers and hue rotation in degrees.

## Audio, languages and captions

Audio is explicit. Add voice, music, effect or source tracks with a declared asset, gainDb, start and end. Use trim, fadeIn and fadeOut in project frames. A track can name a marker from the optional markers array of ID and frame pairs. Its start must match that marker. Select audio required, auto (default) or none on an output. Voice tracks can declare a locale matching the output. Tracks without a locale play across variants.

The CPU mixer converts local audio to 48 kHz stereo. The initial limit is five minutes per source and mix. A short track leaves silence. Narration longer than its interval returns speech_overrun, the excess sample count and an extension in frames. Non-voice tracks may be intentionally trimmed at their end. Each mix receipt includes source hashes, affected sample ranges and RMS levels. A clipping mix fails unless explicitly normalized. peakDb targets sample peak in dBFS. It does not measure integrated loudness or intersample peaks. duckDb reduces music under active voice. A 50 ms hold bridges short gaps.

The output below requests audio, speech ducking, a verified subtitle font and an editable [WebVTT](https://www.w3.org/TR/webvtt1/) sidecar as well as visible captions.

```json
{"id":"french","width":1080,"height":1920,"format":"mp4","safe":0.08,"locale":"fr","audio":"required","mix":{"duckDb":-12,"attackMs":15,"releaseMs":180,"peakDb":-2},"subtitles":{"mode":"both","font":"brand","fontSize":56,"maxLines":2}}
```

Set caption fields id, text, locale, start and end. Optional voice references a matching narration track. Linked cues must fit the declared and decoded voice. Use explicit line breaks for localized phrases. Blank lines, overlapping cues in the same language and text overflow fail validation or preflight. Choose burn, sidecar, both or none. A still can burn the cue at its poster frame. The sidecar filename appends .vtt to the movie name. The receipt includes its digest and the number of selected cues.

## Motion exports

Use even dimensions for H.264 MP4 with optional AAC and VP9 WebM with optional Opus. Only WebM supports motion alpha here. Request alpha and use a transparent canvas. Some players display transparency as black. GIF is silent and palette based. Select audio "none" for a project with tracks. The ceiling is 50 fps and delays round to hundredths of a second. Use a PNG output with a named poster for an exact, lossless frame.

Watch the capture and encoding progress messages. Cancellation stops the encoder and removes staging files. Use a new revision or output ID to keep both artifacts. A duplicate target fails by default. To replace a regular local file up to 512 MiB, pass its current 64-character lowercase SHA-256 as replace. The worker checks it again before renaming the verified file into place. A pre-existing sidecar must match the new cues. Use one writer per project, as filesystem checks cannot exclude an external writer racing the final rename.

### Named frames and reproducibility

Each named poster starts a fresh browser session during a motion render. A standalone PNG and the matching pre-encode motion frame therefore start from the same page state. Keep output dimensions, layer variants, fonts, locale and any burned captions identical. Use the SHA-256 of the PNG against the corresponding preencode entry. A lossy movie decode will have different pixels. Each distinct marker in posters adds startup and asset staging time. Use timeline markers for audio synchronization without an extra capture session.

An animated headline exposed a one-level difference in 3,942 RGB channel samples after 60 frames. Neither full-tile redraws nor CPU composition removed the difference. Fresh sessions avoid depending on the previous frame. Only one browser runs at once per export. Browser events are counted across all sessions.

### Shadows behind protected pictures

A filter on a scaled photograph can introduce a second interpolation step. For a locked picture the renderer now creates a separate colored silhouette from source coverage and the optional alpha mask using [mask intersection](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/mask-composite). It crops that silhouette to the same bounds, then [blurs and offsets it](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Values/filter-function/drop-shadow) beneath the original. The foreground never passes through the shadow filter. The reflection remains a separate effect.
