import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const workflows = new URL("../../.github/workflows/", import.meta.url);

test("only Prism's read-only, credential-free workflow is active", () => {
  const active = readdirSync(workflows).filter((name) => /\.ya?ml$/i.test(name));
  assert.deepEqual(active, ["prism.yml"]);
  const source = readFileSync(new URL("prism.yml", workflows), "utf8");
  assert.match(source, /permissions:\n  contents: read\njobs:/);
  assert.match(source, /persist-credentials: false/);
  assert.doesNotMatch(
    source,
    /\bsecrets\b|\bwrite\b|\bpublish\b|registry-url|pull_request_target|\$\{\{|workflow_run|id-token|environment:/i,
  );
  assert.deepEqual(
    source
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith("- uses:") || line.startsWith("- run:")),
    [
      "- uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262",
      "- uses: actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020",
      "- run: node --test runtime/tests/*.test.mjs",
      "- run: node runtime/tools/check-package.mjs",
    ],
  );
});
