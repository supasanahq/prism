# Offline browser adapter

The optional source adapter lives in `renderer/`. It requires the fork's pinned build dependencies and a separately verified Chrome headless shell. No browser, Puppeteer or native binary is in the bootstrap archive. Distribution of these components requires its own inventory, license and compatibility checks.

Run from a built checkout on macOS arm64 with a trusted browser path and independently reviewed SHA-256.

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
