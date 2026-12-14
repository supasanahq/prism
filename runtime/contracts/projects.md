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

| Operation          | Parameters                        | Result                                                                                                                                  |
| ------------------ | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `project.init`     | Optional id, document or template | New document, initial revision and history snapshot. Refuses replacement                                                                |
| `project.inspect`  | Empty                             | Current revision and document. Use this to diagnose missing media                                                                       |
| `project.validate` | Optional document                 | Revision, verified asset count and declared font digests. The renderer separately decodes fonts before capture                          |
| `project.edit`     | base and edits                    | New revision and previous digest. Each edit selects a layer, output, caption, poster or track by id and replaces only the fields in set |
| `project.split`    | base, layer, frame and right      | Split an unkeyed video layer at the first frame of the new right-hand layer and preserve its source time                                |
| `project.restore`  | base and revision                 | Revalidates the original snapshot and assets and activates it, retaining later snapshots                                                |
| `project.import`   | base and asset                    | Copies approved bytes to a digest path and registers the reference                                                                      |
| `project.still`    | base and asset ID                 | Accept the reviewed mask for this project revision                                                                                      |
| `project.export`   | base                              | New directory containing only prism.json, assets.json and declared authorized files                                                     |

Use the exact current revision for `base`. Example for an unlocked layer, substituting the digest returned by inspection.

```json
{
  "protocol": 1,
  "id": "revision-2",
  "op": "project.edit",
  "params": { "base": "CURRENT_SHA256", "edits": [{ "id": "shape", "set": { "fill": "#c35442" } }] }
}
```

A stale digest leaves the project untouched. Re-read the current document before retrying. Revisions hash canonical UTF-8 JSON with sorted object keys and preserved array order. The active document is `prism.json`. Its assets array is authoritative. History files are indexed by SHA-256. A successful edit returns the two digests for a caller's revision journal. Writes require a local filesystem supporting exclusive creation, hard links and atomic rename. Prism serializes project writes with a `.prism-write` directory. If a writer crashed, first confirm all writers stopped and inspect the active file and history. Remove only an empty stale lock directory, then validate again. Unsupported filesystem operations fail closed.

## Responsive product design

Prepare a JSON file named brief.json with one template field. Supply an assets array with the actual SHA-256, path, rights and redistribution decision for each local file. Inside template, select the product, font and logo by ID. Optionally add an alpha mask of exactly the oriented photo size and a plate (background image) with a normalized focal point in its asset record. The example uses abbreviated digests for readability. Each digest must contain 64 lowercase hex characters.

```json
{
  "template": {
    "id": "autumn",
    "assets": [
      {
        "id": "bottle",
        "path": "assets/bottle.png",
        "sha256": "PHOTO_DIGEST",
        "rights": "local-only",
        "redistribute": false
      },
      {
        "id": "type",
        "path": "assets/type.woff2",
        "sha256": "FONT_DIGEST",
        "rights": "licensed",
        "redistribute": false
      },
      {
        "id": "mark",
        "path": "assets/mark.svg",
        "sha256": "MARK_DIGEST",
        "rights": "owned",
        "redistribute": false
      }
    ],
    "product": "bottle",
    "font": "type",
    "logo": "mark",
    "headlines": ["Ambre doux", "Le calme d’un jardin au premier matin du printemps"],
    "paper": "#eddfcc",
    "light": "#fbf8f2",
    "ink": "#231c18"
  }
}
```

```sh
prism project.init "$(cat brief.json)"
prism project.inspect
prism project.validate
```

The example creates poster (1080 × 1350), banner (1600 × 600), thumbnail (1280 × 720), mockup (1440 × 1080) and carousel-1 and carousel-2 (1080 × 1080). Supply one to twelve headlines. Each carousel page selects its own named frame. All other layouts share the first headline. An agent can edit headline-1, wordmark, paper, surface and optional backdrop layers. The product stays locked above them. Transparent margins on a packshot affect the visible footprint, so trim them before approval. Reflections are opt-in for subjects trimmed to the contact edge.

To render, send a protocol request to the verified renderer worker for each output. Replace REVISION with the digest from inspection.

```json
{
  "id": "poster-1",
  "protocol": 1,
  "op": "snapshot",
  "params": { "base": "REVISION", "output": "poster" }
}
```

The renderer checks the six percent margin for safe layers, balances headlines and fits translations down to 36 pixels. It reports text_overflow if the copy needs rewriting. The optional plate uses a cover crop centered on its focal point, clamped to the source edges. Each output path includes its ID and project revision. Rendering a duplicate never replaces the existing export.

## Assets and rights

Place the approved source under `assets/` and provide an id, relative path, lowercase SHA-256, rights and explicit redistribute flag. The permitted rights are owned, licensed, local-only and revoked. Record required attribution. Confirm rights independently before authorizing any packaging. A local-only or revoked asset cannot be marked redistributable. A restricted or non-redistributable source blocks packaging. The original source remains in place. A package contains the selected revision and approved assets only. Preserve the workspace to keep all history. A second export of the same revision refuses a collision.

Each asset path is a direct child of the assets directory. Nested paths, symlinks, active SVG, archives, scripts and external URLs are refused. Asset limits are in [the protocol](protocol.md). Projects are limited to 512 KiB of formatted JSON. Fonts resolve by declared ID and content digest. Use WOFF2, TTF or OTF with appropriate rights. No system font substitution is promised. Host and renderer checks are separate. A missing, changed or undecodable font must be fixed before rendering.

## Saved selections

A host can attach a versioned `still` record to a derived image in `project.import`. It identifies the source by asset ID and SHA-256, records the action and serialized recipe, and binds additional dependencies by ID and SHA-256. Inspect the mask against the oriented original and review the edges before accepting it. Use `project.still` with the current `base` revision and the mask's `asset` ID. Retain the returned revision for subsequent changes. Acceptance records the review in the project. It authorizes no upload, provider job or spending. To recover a previous selection, restore its project revision.
