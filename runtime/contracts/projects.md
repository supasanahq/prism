# Editable Prism projects

Use a dedicated local directory. Run the standalone `prism` executable or invoke its absolute `bin/prism.mjs` path through Node. Every terminal operation also accepts a protocol 1 request with the same operation name and parameters. Use the stream for large documents.

## First project

```sh
prism project.init '{"id":"launch"}'
prism project.inspect
prism project.validate
```

The example is a geometry fixture with a fade, separate poster layout and a 15-second reel. It exercises the format and requires no assets. It is not a finished production example. To start from an authored file instead, pass `{"document": ...}` to init. The [example](example.prism.json) conforms to the [v1 JSON Schema](prism.schema.json). The runtime also checks references, intervals and rights. A project ID belongs to the project. Every other ID must be unique across layers, scenes, slots, assets, audio, captions, posters and outputs. Frames are zero-based. Intervals include start and exclude end. Keyframes use global frame numbers. Crossfades belong to incoming scenes. The default example names a fully settled state at frame 360.

## Operation contract

| Operation | Parameters | Result |
| --- | --- | --- |
| `project.init` | Optional id or document | New document, initial revision and history snapshot. Refuses replacement |
| `project.inspect` | Empty | Current revision and document. Use this to diagnose missing media |
| `project.validate` | Optional document | Revision, verified asset count and declared font digests. The renderer separately decodes fonts before capture |
| `project.edit` | base and edits | New revision and previous digest. Each edit selects a layer, output, caption, poster or track by id and replaces only the fields in set |
| `project.restore` | base and revision | Revalidates the original snapshot and assets and activates it, retaining later snapshots |
| `project.import` | base and asset | Copies approved bytes to a digest path and registers the reference |
| `project.export` | base | New directory containing only prism.json, assets.json and declared authorized files |

Use the exact current revision for `base`. Example for an unlocked layer, substituting the digest returned by inspection.

```json
{"protocol":1,"id":"revision-2","op":"project.edit","params":{"base":"CURRENT_SHA256","edits":[{"id":"shape","set":{"fill":"#c35442"}}]}}
```

A stale digest leaves the project untouched. Re-read the current document before retrying. Revisions hash canonical UTF-8 JSON with sorted object keys and preserved array order. The active document is `prism.json`. Its assets array is authoritative. History files are indexed by SHA-256. A successful edit returns the two digests for a caller's revision journal. Writes require a local filesystem supporting exclusive creation, hard links and atomic rename. Prism serializes project writes with a `.prism-write` directory. If a writer crashed, first confirm all writers stopped and inspect the active file and history. Remove only an empty stale lock directory, then validate again. Unsupported filesystem operations fail closed.

## Assets and rights

Place the approved source under `assets/` and provide an id, relative path, lowercase SHA-256, rights and explicit redistribute flag. The permitted rights are owned, licensed, local-only and revoked. Record required attribution. Confirm rights independently before authorizing any packaging. A local-only or revoked asset cannot be marked redistributable. A restricted or non-redistributable source blocks packaging. The original source remains in place. A package contains the selected revision and approved assets only. Preserve the workspace to keep all history. A second export of the same revision refuses a collision.

Each asset path is a direct child of the assets directory. Nested paths, symlinks, active SVG, archives, scripts and external URLs are refused. Asset limits are in [the protocol](protocol.md). Projects are limited to 512 KiB of formatted JSON. Fonts resolve by declared ID and content digest. Use WOFF2, TTF or OTF with appropriate rights. No system font substitution is promised. Host and renderer checks are separate. A missing, changed or undecodable font must be fixed before rendering.
