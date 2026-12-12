# Design

## Context

The public fork starts at upstream commit a913c607838a90da648a1f3051438d48c3d5a9bd. Core, engine and producer supply deterministic media capture. Studio contains the upstream interactive editing experience. Keep the public distribution independent of private services.

## Goals / Non-Goals

Deliver a local, inspectable runtime for agent hosts. A single source produces matching static and motion assets. Limit the optional visual surface to feedback. Leave conversation, remote generation, budgets and account management with the host.

## Decisions

- Retain the upstream merge base. Put new document and image processing logic behind package boundaries and isolate Studio changes. Audit all upstream hooks, inherited CI, downloads and telemetry before enabling distribution. Preserve licenses, modification notices and third-party credits.
- Ship pinned artifacts and a versioned JSON protocol with capability and feature negotiation, progress, evidence, typed errors and cancellation. Separate image-only setup from the producer's Node, Chrome and FFmpeg requirements. Keep installation opt-in and reversible.
- Use relative assets with digests, pinned fonts, stable IDs, typed slots, ordered layers, locked subjects, frame-based timelines, audio tracks, poster states and named variants. Compile to seekable HTML. Share layout across poster and video to avoid drift. Keep advanced custom compositions as opaque source with explicit trust, isolation and declared bindings.
- Use Sharp for raster transforms and the producer for capture and encoding. Use a matched lossless snapshot before encoding to test still and motion parity. Keep protected foreground pixels outside generative edits. Supply an explicit mask when the optional segmentation model is unsuitable.
- The renderer reads staged assets only and cannot fetch or use host credentials. Local review uses an expiring loopback session and returns time, revision, layer and comment. Keep controls keyboard-accessible and support reduced motion.

## Risks / Trade-offs

- Platform differences → pin browser and fonts, validate geometry and decoded media, report support by platform.
- Imported code → sandbox executable input or refuse it and keep the declarative path available.
- Fork drift → review each upstream change against a tested revision and offline fixtures.

## Migration Plan

Publish an opt-in versioned runtime after local acceptance. Revert to the prior verified artifact on a regression. Preserve editable documents, old readers and receipts. Check the README, package notices and compatibility matrix with every release.
