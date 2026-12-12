# Prism by Halleyfy

An open-source local creative runtime for agent harnesses. Prism is in development. Its first milestone is an editable product poster and a matching short video made from the same source.

## Available today in this checkout

Use Node.js 22.19 or later. These commands need no account, downloads or media packages.

```sh
node runtime/bin/prism.mjs capabilities
node runtime/bin/prism.mjs components
node --test runtime/tests/*.test.mjs
```

The [agent protocol](runtime/contracts/protocol.md) exposes version negotiation, local component discovery, asset checks and [editable projects](runtime/contracts/projects.md). The [runtime guide](runtime/README.md) explains how to inspect, install, roll back and remove an optional component. Media creation and rendering are still under development. The active runtime advertises only operations it can run.

[Two authoring modes](docs/prism-authoring.md) explains how to work with the declarative document and how to archive separately approved custom sources. Custom scripts cannot execute in this build.

## How to contribute

Read the [engine proposal](openspec/changes/build-prism-engine/proposal.md), [task list](openspec/changes/build-prism-engine/tasks.md) and [maintenance guide](docs/prism-maintenance.md). Keep agent setup deliberate, preserve originals and provide runnable evidence for user-visible changes. Run the package audit from the repository root before distributing anything.

## Origin and license

Prism is an independent fork of [HyperFrames](https://github.com/heygen-com/hyperframes). The [upstream guide](UPSTREAM.md) describes the original project and its separate services. Its commands, account flows and publishing instructions apply to upstream development. Prism keeps its own runtime and release checks.

[Apache 2.0](LICENSE) · [Notice](runtime/NOTICE) · [Credits](CREDITS.md) · [Changes](runtime/CHANGES.md)
