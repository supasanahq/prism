# Prism by Halleyfy

Local creative tools for agents. This development build supports [editable projects](contracts/projects.md), protocol discovery and offline component setup. Check the returned operations before requesting work. No setup, upload or account access occurs during discovery.

Use Node 22.19 or later from this directory.

```sh
node bin/prism.mjs --version
node bin/prism.mjs capabilities
printf '%s\n' '{"id":"demo","protocol":1,"op":"hello","params":{"versions":[1]}}' | node bin/prism.mjs
```

The standard input interface accepts one JSON request per line. Each event identifies its request. Keep diagnostics off stdout. Errors identify the failing field and a safe next action. Protocol selection is independent of the installed package version. See [the contract](contracts/protocol.md).

The host controls permissions and spending. Install optional components only when requested. This package contains no installer hooks, cloud integration, model weights, media, fonts or third-party binaries. See [the inventory](THIRD-PARTY.md).

## Optional components

Use `prism components` to see the host platform and active versions. The portable protocol runs on Node 22.19+ and needs no optional binaries. Native components require an exact platform match. No native release is implied by discovery. Unknown sizes remain null until a concrete release is supplied.

A local release directory contains a version 1 `component.json`. Its fields are `format` and `protocol` (both 1), `component` (runtime, renderer, image, ffmpeg or browser), `version`, `platform` (Node platform and architecture joined by a dash or portable), `license` (one listed file) and `files`. Each entry declares a portable relative path, byte count in `bytes`, lowercase `sha256` and boolean `executable`. Components are unpacked files only. No package hooks run. The maximum is 4096 files and 4 GiB per component.

Use an independently trusted manifest digest. A digest supplied by an untrusted project is insufficient. The host can additionally pin an Ed25519 public key for a raw detached `component.sig`. Management operations are explicit terminal actions outside project requests.

```sh
prism plan image ./component "$TRUSTED_SHA256"
prism setup image ./component "$TRUSTED_SHA256"
prism rollback image
prism remove image
```

Planning reads only the manifest and reports total bytes, license and target platform. Setup stages and verifies every file and activates by replacing a pointer under `~/.halleyfy/prism/components`. A failed activation leaves the prior selection. Rollback rechecks the previous version. Removal deletes managed releases of that component only. Project assets and agent settings belong outside the managed directory.

## Retired segmentation components

Local product and portrait models no longer run. Use a previously saved alpha mask offline or request automatic extraction through Halleyfy with separate upload and spending authority. Discovery lists active legacy installations as retired with no setup action. To remove an old installation explicitly, use `prism remove portrait` or `prism remove product`. Project assets remain in the project directory.
