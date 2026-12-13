# Prism by Halleyfy

Prism lets an agent turn one editable project into a poster and a matching short video. Run it locally from an existing agent harness. Keep original media, inspect a frame, revise the headline or audio mix and restore earlier versions without another generation charge.

## Try the preview

Use the [Apple silicon kit](https://github.com/supasanahq/prism/releases/tag/v0.1.0-dev.4) with Halleyfy CLI 0.3.0 and Node 24.19.0. Check the ZIP against the [signed SHA-256 record](https://github.com/supasanahq/prism/blob/9ea7d95a53d57036e78605c5589f8f79e26bdd26/docs/releases/prism-0.1.0-dev.4.json) before extracting it. Start with `halleyfy capabilities --offline --json`. Follow the kit README to preview installation sizes and activate only the requested components.

The ZIP contains the runtime, renderer and photo setup recipes. Bring the [pinned browser and media tools](docs/prism-renderer.md) separately. [Photo editing and automatic masks](docs/prism-image.md) require additional packages and, for masks, authorized model weights. A missing component stops the operation. Local work needs no service account.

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
