# Proposal

## Why

An agent should be able to deliver both a poster and a matching commercial from one editable project. The upstream video framework provides frame capture, while image operations, a shared document and an optional reviewer need a coherent public interface.

## What Changes

- Maintain Prism by Halleyfy as an Apache-2.0 fork with isolated local rendering and opt-in components.
- Compose images, video, motion, audio and captions using the same editable source, with evidence for revision and review.
- Expose an independent local runtime protocol. A separate caller can supply assets, make creative decisions and handle any paid operations.

## Capabilities

### New Capabilities

- `prism-runtime` defines local distribution, trust and compatibility.
- `creative-document` defines portable source and variants.
- `image-editing` defines raster operations and locked foregrounds.
- `motion-production` defines tracks, sound and export.
- `local-review` defines review evidence and frame feedback.

### Modified Capabilities

No earlier OpenSpec contracts exist here.

## Impact

Fork packaging and CI, local CLI, engine, producer, core, player, Studio and new image and document modules. Maintain a narrow boundary with host agents. No hosted account, purchase or external service is required for installed local features.
