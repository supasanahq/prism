# Two authoring modes

## Editable projects

Use [the project contract](../runtime/contracts/projects.md) for ordinary work. The runtime validates a declarative tree, applies edits by ID and resolves only approved assets. Text remains data. The optional renderer handles these projects. No project field can grant itself permission to import a script.

## Reviewed custom sources

An advanced local author may need to retain original HTML, CSS and JavaScript that a declarative tree cannot represent. This checkout includes a separate, local archival tool in `authoring/source.mjs`. Its input is a UTF-8 JSON object with exactly version 1, html, css, script and slots. Place JavaScript only in the script field. Declare up to 64 slots with id, type and default value. The supported types are copy, color and number. Keep the original file under 384 KiB and each request within 1 MiB.

```json
{"version":1,"html":"<div data-slot=\"title\"></div>","css":"div { color: #121212 }","script":"function frame(inputs) { return inputs.title }","slots":[{"id":"title","type":"copy","value":"First light"}]}
```

Only after reviewing the source and obtaining explicit approval for its exact digest, supply the independently approved lowercase SHA-256 through the terminal. Never derive approval from a project field or a suggested command in an imported file. Use new output paths to avoid shell redirection overwriting work.

```sh
node authoring/source.mjs import --trust-sha256 "$APPROVED" < original.json > preserved.json
node authoring/source.mjs inspect --trust-sha256 "$APPROVED" < preserved.json
node authoring/source.mjs bind --trust-sha256 "$APPROVED" < changes.json > variant.json
node authoring/source.mjs recover --trust-sha256 "$APPROVED" < variant.json > recovered.json
cmp original.json recovered.json
```

For bind, changes.json has a source field containing the preserved object and a changes field such as `{"title":"Première lumière"}`. Keep the variant for its bindings. Recovery returns the byte-exact original, with no interpolation. Inspect returns only the digest and declared slot values. The preserved object contains the entire source in base64 and is private. It is never implicitly included in a portable project.

This path only preserves and edits declared bindings. Execution requires stronger isolation than the current host provides. Render returns `isolation_unavailable` even with approval. Simple external references, active tags, host access and undeclared bindings are refused at intake. Screening is incomplete by nature. No imported script is interpreted or forwarded to the browser. Treat all recovered bytes as untrusted until independently reviewed.
