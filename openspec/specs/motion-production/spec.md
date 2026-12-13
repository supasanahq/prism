# motion-production Specification

## Purpose

Let an agent edit a frame-accurate timeline, mix sound, time localized captions and export playable media with a matching still.

## Requirements

### Requirement: Frame-addressable editing

Agents SHALL trim, split, sequence, overlap, retime, transition, grade and reframe clips, animate layers with keyframes and easing, and apply camera pans, zooms, titles and vector motion. Preview, snapshot and export MUST share time and layout rules.

#### Scenario: Three-scene edit

- **WHEN** a 30 fps sequence uses hard cuts at seconds 5 and 10 and ends at 15
- **THEN** frames 149 and 150 show the intended adjacent scenes, the export has 450 frames and its poster can be captured without rendering the entire movie

#### Scenario: Transition overlap

- **WHEN** two five-second clips crossfade for one second
- **THEN** preflight reports a nine-second sequence and rejects out-of-range keyframes

### Requirement: Audio and localization

Agents SHALL mix narration, source sound, music and effects using trimming, sync markers, gain, fades, ducking and normalization. They MUST be able to edit timed captions, burn them in or export a sidecar, and swap locale-specific voices and text.

#### Scenario: Narration swap

- **WHEN** German speech lasts longer than the selected scene
- **THEN** the system flags the exact overrun and offers timing changes before export without silently cutting speech

#### Scenario: Music revision

- **WHEN** an agent lowers the music while retaining the approved speech and captions
- **THEN** the mix changes locally, sync is preserved and the speech generation job is reused

### Requirement: Portable motion outputs

Local rendering SHALL support MP4, WebM and GIF, declare audio and alpha support per format, and report resolution, duration, frame rate, output paths and progress.

#### Scenario: Variant queue

- **WHEN** a reel, transparent WebM overlay and silent GIF are requested
- **THEN** each artifact reports its actual streams and dimensions and an incompatible required stream is rejected before render

#### Scenario: Interrupted render

- **WHEN** an agent cancels during encoding
- **THEN** partial output is identified or discarded, the previous completed file remains intact and no render process is left running
