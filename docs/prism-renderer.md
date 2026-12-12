# Offline browser adapter

The optional source adapter lives in `renderer/`. It requires the fork's pinned build dependencies and a separately verified Chrome headless shell. No browser, Puppeteer or native binary is in the bootstrap archive. Distribution of these components requires its own inventory, license and compatibility checks.

Run from a built checkout on macOS arm64 with a trusted browser path and independently reviewed SHA-256.

```sh
export PRISM_TEST_BROWSER=/absolute/path/to/chrome-headless-shell
export PRISM_TEST_BROWSER_SHA256="$REVIEWED_BROWSER_DIGEST"
node --import ./packages/producer/scripts/no-network.mjs --test renderer/*.test.mjs
```

The host supplies the browser configuration. The project supplies only data. The renderer copies approved, digest-checked assets to a temporary directory, verifies the browser binary, uses an empty profile and passes an explicit environment containing only stage paths, time zone, language and tracking opt-out. It uses a [pipe and cancellation signal](https://pptr.dev/api/puppeteer.launchoptions), [offline mode](https://pptr.dev/api/puppeteer.page.setofflinemode), a [deny-by-default content policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/default-src) and [request interception](https://pptr.dev/guides/network-interception). Only validated, bounded media data URLs enter the document. No remote debugger socket, local web server, credential proxy or direct filesystem URLs are required. The adapter rejects extra targets, navigation, external requests and browser log errors. [Blink labels blocked local resources as JavaScript errors](https://github.com/chromium/chromium/blob/main/third_party/blink/renderer/core/loader/base_fetch_context.cc).

The browser callback belongs to the trusted adapter. Never accept it, launch arguments or the executable pin from project input. Project HTML, scripts and archives are unsupported here. The data URL limit is 32 MiB per supported image or font. Video streaming and native decoders need separate bounds and evidence. These tests monitor page events and protect Node fetch and DNS in the test lane. A production offline campaign also requires host-level monitoring.
