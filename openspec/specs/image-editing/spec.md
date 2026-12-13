# image-editing Specification

## Purpose

Give agents local photo and layer editing tools that preserve originals and protect approved subject pixels when the surroundings change.

## Requirements

### Requirement: Local photo processing

Agents SHALL inspect dimensions, orientation, transparency, colors and metadata and apply crop, resize, rotate, mirror, perspective, exposure, contrast, saturation, temperature, blur, sharpen, grain and vignette. Exports MUST support PNG, JPEG and WebP with dimensions, quality and metadata policy.

#### Scenario: Transparent product

- **WHEN** an agent crops an oriented photo, adjusts light and exports transparent PNG and WebP plus opaque JPEG
- **THEN** orientation is correct, alpha survives where supported, JPEG uses the specified matte, private location metadata is removed by default and the source digest is unchanged

#### Scenario: Invalid crop

- **WHEN** a crop is outside the visible bounds
- **THEN** the agent gets a field error and valid bounds without overwriting the destination

### Requirement: Layered design and product protection

The system SHALL combine masks, blend modes, opacity, shadows, reflections, gradients, logos, text, SVG and layout guides into reusable posters, banners, carousel pages, product mockups and thumbnails. A locked subject MUST be composited from the approved asset with only declared transforms.

#### Scenario: Edit surroundings

- **WHEN** an agent changes the background behind a locked label and adds a headline
- **THEN** the interior of the protected region matches the approved layer at its specified transform and the headline remains separately editable

#### Scenario: Conflicting edit

- **WHEN** a generative request would redraw a protected product
- **THEN** the plan refuses it and offers a separate background or asks for an explicit unlock

### Requirement: Cutout and retouch handoff

Agents SHALL be able to supply a mask, request supported segmentation and inspect the resulting alpha before reuse. Local extraction and remote reconstruction MUST be separately discoverable.

#### Scenario: Product cutout

- **WHEN** only a portrait model is available for a perfume bottle
- **THEN** the agent is offered a supplied mask or eligible separately quoted product segmentation and receives no fabricated cutout

#### Scenario: Retouch approval

- **WHEN** a mask is used to request generative fill or expansion
- **THEN** the handoff describes changed and preserved regions and requires an authorized host quote before upload or remote execution
