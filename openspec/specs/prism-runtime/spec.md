# prism-runtime Specification

## Purpose

Let an agent discover, verify, install and recover the optional local engine while keeping projects private and existing generation commands available.

## Requirements

### Requirement: Optional creative runtime

Prism SHALL expose a standalone runtime that a caller can discover without installing optional media dependencies. Installation of Prism, model weights, browsers and agent skills MUST be explicit, itemized and reversible.

#### Scenario: Clean home

- **WHEN** an agent discovers capabilities with no runtime installed
- **THEN** it receives missing components, supported platforms, sizes and setup instructions with no login, installation or skills writes

#### Scenario: Interrupted update

- **WHEN** a runtime artifact is corrupted or incompatible
- **THEN** setup refuses activation, retains the working version and reports the failed component

#### Scenario: Remove Prism

- **WHEN** an operator removes the runtime
- **THEN** the host CLI, project sources, assets and receipts remain intact

### Requirement: Local trust boundary

Installed local operations SHALL work offline without telemetry, vendor accounts or billable fallback. Imported projects MUST restrict file access to authorized assets and outputs, isolate executable content, bound resource use and report unsupported isolation.

#### Scenario: Offline export

- **WHEN** a project uses bundled fonts and local footage while outbound traffic is denied
- **THEN** the output and zero-dollar receipt are produced without a network attempt

#### Scenario: Untrusted project

- **WHEN** an import tries to access secrets, an external URL, an escaping symlink or unsupported script
- **THEN** processing stops safely with a diagnostic before disclosure or changes outside the workspace

### Requirement: Independent distribution

Prism SHALL ship open source under Apache 2.0 with required notices, marked modifications, upstream revision and dependency provenance. Its normal product surfaces MUST use Prism branding without vendor promotion, account prompts or visible export watermarks.

#### Scenario: Fresh distribution

- **WHEN** a maintainer audits the release bundle, preview, output and documentation
- **THEN** the bundle identifies upstream code and applicable notices, the experience identifies Prism by Halleyfy and the export contains only requested artwork

#### Scenario: Update regression

- **WHEN** an upstream merge introduces auto-installation or unsolicited network activity
- **THEN** release checks reject that build and the previous runtime remains available
