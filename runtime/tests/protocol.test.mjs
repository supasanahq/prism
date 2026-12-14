import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { requests, validate, MAX_BYTES } from "../src/protocol.mjs";
import examples from "../contracts/examples.json" with { type: "json" };

const cli = fileURLToPath(new URL("../bin/prism.mjs", import.meta.url));

test("public host fixtures agree on negotiation, ordering, spending and safe errors", (t) => {
  const home = mkdtempSync(join(tmpdir(), "prism-test-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const lines = examples.map(({ request }) => JSON.stringify(request));
  const result = spawnSync(process.execPath, [cli], {
    input: lines.join("\n"),
    encoding: "utf8",
    cwd: home,
    env: { HOME: home },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  const events = result.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  for (const { request, expected } of examples) {
    for (const percent of expected.progress ?? []) {
      assert.deepEqual(events.shift(), {
        id: request.id,
        protocol: 1,
        type: "progress",
        phase: "discovery",
        percent,
      });
    }
    const last = events.shift();
    assert.equal(last.id, request.id);
    assert.equal(last.type, expected.type);
    assert.equal(last.protocol, 1);
    if (expected.code) {
      assert.equal(last.error.code, expected.code);
      assert.equal(last.error.retryable, false);
      assert.ok(last.error.remedy && last.error.field);
    } else {
      assert.equal(last.data.selected, expected.selected);
      assert.equal(last.data.runtime.contract, "prism/1");
      assert.deepEqual(last.data.supported, [1]);
      for (const name of ["hello", "capabilities"]) {
        const op = last.data.operations[name];
        assert.equal(op.execution, "local");
        assert.equal(op.uploads, false);
        assert.equal(op.writes, false);
        assert.equal(op.cost_usd, 0);
      }
    }
  }
  assert.equal(events.length, 0);
  assert.deepEqual(readdirSync(home), []);
});

test("bounded decoder resumes after oversize, invalid UTF-8, and malformed input", async () => {
  const input = [
    Buffer.alloc(MAX_BYTES),
    Buffer.from([32, 10, 255, 10]),
    Buffer.from("private!\n{"),
    Buffer.from("}\nnull"),
  ];
  const events = await Array.fromAsync(requests(Readable.from(input)));
  assert.deepEqual(
    events.map((x) => x.error?.code ?? x.request),
    ["request_too_large", "invalid_json", "invalid_json", {}, null],
  );
  assert.ok(!JSON.stringify(events).includes("private!"));
});

test("CLI reports a stable failure without echoing user input", () => {
  const result = spawnSync(process.execPath, [cli, "private-value"], { encoding: "utf8" });
  assert.equal(result.status, 2);
  assert.equal(JSON.parse(result.stdout).error.code, "unknown_operation");
  assert.ok(!result.stdout.includes("private-value"));
});

test("a retired extraction never becomes an implicit upload or a new operation", () => {
  const request = { id: "legacy", protocol: 1, op: "image.cutout", params: { subject: "product" } };
  const error = validate(request).error;
  assert.equal(error.code, "local_model_retired");
  assert.match(error.remedy, /mask.*Halleyfy/);
  assert.equal(error.retryable, false);
});
