# creative-document Specification

## Purpose

Keep still images, timed compositions and format variants editable from one versioned project so agents can reproduce approved results or restore an earlier revision.

## Requirements

### Requirement: Editable shared source

A versioned document SHALL describe stable scene and layer IDs, relative asset references and digests, fonts, stacking, masks, transforms, typography, color, vector art, effects, timing, audio, constraints and named outputs. Original sources and prior revisions MUST survive edits.

#### Scenario: Round trip

- **WHEN** an agent exports a project, moves it and reopens it in another harness
- **THEN** the new session resolves the same assets and IDs, edits one named layer and can restore the prior revision

#### Scenario: Invalid document

- **WHEN** an input has duplicate IDs, missing fonts, an unsupported major version or a broken reference
- **THEN** validation returns the affected paths and remedy before rendering or spending

### Requirement: Still and motion parity

The system SHALL render both dedicated still layouts and chosen timeline frames using the same design and assets as motion. It MUST let an agent select a poster time, inspect a layer and change motion without rebuilding the still.

#### Scenario: Animated title

- **WHEN** a title fades in over an approved still and the poster uses its fully visible state
- **THEN** both outputs use the requested typography, position and artwork with matching geometry before encoding

#### Scenario: Missing poster

- **WHEN** a still requests a frame outside the scene
- **THEN** validation explains the permitted range and does not silently capture a blank frame

### Requirement: Reusable templates and responsive variants

Agents SHALL bind typed copy, color, media, logo, font and locale slots, select per-format overrides, and produce batches with deterministic names and safe areas. Invalid rows MUST be identifiable before any paid run.

#### Scenario: Translate and reframe

- **WHEN** long German copy is applied to square, portrait and landscape layouts
- **THEN** the engine applies declared wrapping and focal constraints and identifies any overflow by layer, output and locale

#### Scenario: Batch collision

- **WHEN** two catalog rows target one file or supply invalid slot types
- **THEN** preflight identifies both rows or invalid fields and preserves existing outputs
