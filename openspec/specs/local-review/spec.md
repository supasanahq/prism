# local-review Specification

## Purpose

Give agents measurable quality checks and let a reviewer comment on exact frames locally without modifying the source.

## Requirements

### Requirement: Technical evidence

Agents SHALL inspect images, video and sound locally for dimensions, aspect, format, duration, frame rate, expected streams, silence, clipping, subtitle timing, safe areas, font readiness and overflow where applicable. Results MUST identify measured values, tolerances, severity, affected layers or timestamps and evidence.

#### Scenario: Silent narration

- **WHEN** the file contains an audio stream with silence where speech is required
- **THEN** the stream check passes, the audibility check fails and the report identifies the silent interval

#### Scenario: Image comparison

- **WHEN** a required transparent cutout is flattened or a protected label changes
- **THEN** the review flags the affected output and region and records the relevant reference or comparison image

### Requirement: Optional local review

Prism SHALL offer an explicit local preview with playback, scrubbing, layer inspection, variant comparison and frame-specific feedback export. People MUST be able to review with a keyboard and reduced motion. The agent remains responsible for edits.

#### Scenario: Review handoff

- **WHEN** a reviewer flags the headline on scene three
- **THEN** the agent receives the revision, time, layer and comment, with no automatic generation or publication

#### Scenario: Private preview

- **WHEN** a reviewer starts and stops the preview
- **THEN** access is restricted to the authorized local session, unapproved origins cannot read files and closing it releases the server
