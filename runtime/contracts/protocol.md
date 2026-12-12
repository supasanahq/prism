# Prism protocol 1

Use UTF-8 JSON lines, at most 1 MiB per request excluding LF. Send a short string `id`, numeric `protocol`, string `op` and object `params`. An ID is unique among outstanding requests. Requests on one stream are serialized. A truncated line at EOF is accepted only if it forms valid JSON. Invalid UTF-8 or JSON yields one error with a null ID. Send `hello` with integer `versions` before using a new release. No session state is assumed.

Each request ends with exactly one `result` or `error` event. Optional `progress` events carry a phase and integer percent in increasing order for the same ID. Error data contains a stable code, field, message, remedy and retry safety. Unsupported protocol or operation requires a different request. Paths, prompts, arbitrary input strings and stack traces are never echoed in errors. End the input stream to exit. Direct terminal calls exit with status 2 on invalid requests. Stream clients inspect each final event.

`hello` returns the negotiated version, supported versions, runtime name and version, contract revision and operation descriptors. `capabilities` lists actual operations and prerequisites. Each descriptor declares input and result constraints, execution location, spending, writes and upload behavior. Discovery is offline. Unknown fields in a request fail closed. Clients can ignore extra response fields.

Launch from the authorized project directory. The operation `assets.check` takes `params.assets`, an array of objects with lowercase `id`, `path` such as `assets/logo.svg` and a lowercase SHA-256 digest in `sha256`. It verifies up to 256 regular, unlinked local media files with 512 MiB per file, 1 MiB per static SVG and 1 GiB total. It returns names, IDs, byte counts and hashes and removes temporary copies. Files are staged under generated names. Unsupported archives, scripts, external references and active SVG features are refused. This checks file boundaries and signatures. Full decoding and visual review are separate.

The [project operations](projects.md) use the same request and error envelopes. Project writes require access to a dedicated workspace. Changes to an existing project require a matching base digest.

The public compatibility fixtures in `examples.json` are consumed by host and runtime contract tests. Parse responses by field name. A new incompatible request format needs a new protocol number.
