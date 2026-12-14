# Prism by Halleyfy

Prism lets an agent turn one editable project into a poster and a matching short video. Run it locally from an existing agent harness. Keep original media, inspect a frame, revise the headline or audio mix and restore earlier versions without another generation charge.

## Get started

Use [Prism 0.1.1](https://github.com/supasanahq/prism/releases/tag/v0.1.1) with Halleyfy CLI 0.6.0. Test for supported features in the agent's own environment.

```sh
halleyfy capabilities --offline --json
halleyfy prism setup --dry-run --json
```

Choose the [installation](docs/prism-platforms.md) that fits the project.

- For editable projects, `halleyfy prism setup --component runtime` works offline.
- For rendering and image editing, approve the downloads and run `halleyfy prism setup`. Native kits support Apple silicon and Intel Macs, Windows x64, and glibc Linux x64 and arm64 with Chromium system libraries. The 0.1.1 development build accepts [existing masks](docs/prism-image.md) offline and leaves all AI operations to Halleyfy.
- To render inside an isolated Linux container, run `halleyfy prism setup --docker` and add `--docker` to snapshot and render. Docker uses the network for setup. Rendering receives only the declared sources.

Local work costs no service fees and uses no account. A missing component stops the operation. Execution never switches to a hosted service automatically.

Give your agent a fresh copy of the [editable example](https://halleyfy.com/gallery) and ask it to validate the revision, render the poster and report its path and checks. The [perfume example](examples/prism-perfume/README.md) explains the verification procedure.

## Available today in this checkout

Use Node.js 22.19 or later. These commands need no account, downloads or media packages.

```sh
node runtime/bin/prism.mjs capabilities
node runtime/bin/prism.mjs components
node --test runtime/tests/*.test.mjs
```

The [agent protocol](runtime/contracts/protocol.md) exposes version negotiation, local component discovery, asset checks and [editable projects](runtime/contracts/projects.md). The [runtime guide](runtime/README.md) explains how to inspect, install, roll back and remove an optional component. The active runtime reports the operations available with your installed components.

[Two authoring modes](docs/prism-authoring.md) explains how to work with the declarative document and how to archive separately approved custom sources. Custom scripts cannot execute in this build.

## How to contribute

Read the [engine proposal](openspec/changes/archive/2026-12-13-build-prism-engine/proposal.md), [task list](openspec/changes/archive/2026-12-13-build-prism-engine/tasks.md) and [maintenance guide](docs/prism-maintenance.md). Keep agent setup deliberate, preserve originals and provide runnable evidence for user-visible changes. Run the package audit from the repository root before distributing anything.

## Origin and license

Prism is an independent fork of [HyperFrames](https://github.com/heygen-com/hyperframes). The [upstream guide](UPSTREAM.md) describes the original project and its separate services. Its commands, account flows and publishing instructions apply to upstream development. Prism keeps its own runtime and release checks.

[Apache 2.0](LICENSE) · [Notice](runtime/NOTICE) · [Credits](CREDITS.md) · [Changes](runtime/CHANGES.md)
