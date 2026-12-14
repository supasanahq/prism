# Prism 0.1.1 development distribution

Use the matching Halleyfy CLI. The runtime can validate projects without downloads. The renderer and photo workers each have a separate, platform-specific manifest. Run `halleyfy prism setup --dry-run --json` for the archive list, sizes and terms. Node 22.19 or later is required. Native media builds target Windows x64, macOS arm64 and x64, and glibc Linux arm64 and x64 with Chromium system libraries. Use the Docker renderer where a compatible browser sandbox or shared libraries are unavailable.

Each gzip recipe contains a component manifest plus source files and instructions for locating verified external bytes. The browser comes from [Chrome for Testing](https://googlechromelabs.github.io/chrome-for-testing/). Codecs come from [ffmpeg-static](https://github.com/eugeneware/ffmpeg-static/releases/tag/b6.1.1). Native libraries come from the npm registry. Sharp uses libvips. Supplied masks work offline. Hosted AI requests run only through Halleyfy. Review the external licenses before deployment or re-distribution.

## Maintainers

Run `python3 distribution/lock-tools.py CACHE` to refresh the external executable inventory. Compare it to distribution/tools.json. From a clean checkout, run `bun install --frozen-lockfile --ignore-scripts --linker=hoisted` and `bun run build`. Put the pinned npm pack archives for @img/sharp (0.35.5) and @img/sharp-libvips (1.3.4, except Windows) for each target in CACHE. Run `python3 distribution/assemble.py CACHE NEW_DIRECTORY`. The inputs stay on the builder. Review the recipe catalog and unpacking checks before pinning it in the CLI with scripts/import-prism.mjs. The runtime and native manifests and each archive are SHA-256 bound. Keep previous pins for rollback.

The private host decides whether to launch the isolated container renderer. Its container entry requires a dedicated sandbox with no outbound network, a read-only installation, a per-job scratch area and an unprivileged user. Do not set PRISM_ISOLATED_CONTAINER on a native host.
