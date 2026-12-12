import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { sourceCommand } from "./source.mjs";

const raw = (value) => Buffer.from(JSON.stringify(value, null, 2) + "\n");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const example = {
  version: 1,
  html: '<div data-slot="title"></div>',
  css: "div { color: #111111 }",
  script: "function frame(inputs) { return inputs.title; }",
  slots: [
    { id: "title", type: "copy", value: "Café" },
    { id: "ink", type: "color", value: "#f0c814" },
  ],
};
test("local import preserves exact HTML, script and formatting across authorized bindings", () => {
  const bytes = raw(example),
    pin = hash(bytes);
  const source = sourceCommand("import", bytes, pin);
  const bound = sourceCommand("bind", raw({ source, changes: { title: "Français" } }), pin);
  const info = sourceCommand("inspect", raw(bound), pin);
  assert.equal(info.slots[0].value, "Français");
  assert.equal(info.executable, false);
  assert.ok(!JSON.stringify(info).includes("function frame"));
  const reply = spawnSync(
    process.execPath,
    [fileURLToPath(new URL("./source.mjs", import.meta.url)), "recover", "--trust-sha256", pin],
    { input: raw(bound) },
  );
  assert.equal(reply.status, 0);
  assert.deepEqual(reply.stdout, bytes);
  assert.throws(() => sourceCommand("render", raw(bound), pin), { code: "isolation_unavailable" });
});
test("no approval in the project, unknown or mismatched bindings, forged source and active references fail closed", () => {
  const data = raw(example),
    pin = hash(data);
  assert.throws(() => sourceCommand("import", data), { code: "approval_required" });
  const source = sourceCommand("import", data, pin);
  for (const changes of [{ unknown: 2 }, { ink: "url(example)" }, { title: false }])
    assert.throws(() => sourceCommand("bind", raw({ source, changes }), pin), {
      code: "invalid_binding",
    });
  assert.throws(
    () =>
      sourceCommand(
        "recover",
        raw({ ...source, bytes: raw({ ...example, css: "" }).toString("base64") }),
        pin,
      ),
    { code: "approval_required" },
  );
  for (const unsafe of [
    { html: '<img src="file:///private">' },
    { html: "<script></script>" },
    { script: "fetch('/data')" },
    { script: "process.env" },
    { css: "@import './secret'" },
    { slots: example.slots.concat(example.slots) },
  ]) {
    const bytes = raw({ ...example, ...unsafe });
    assert.throws(() => sourceCommand("import", bytes, hash(bytes)), /unsafe|invalid_slot/);
  }
  assert.throws(() => sourceCommand("import", Buffer.alloc(400000), pin), { code: "source_limit" });
});
