import { test } from "node:test";
import assert from "node:assert/strict";
import Ajv2020 from "ajv/dist/2020.js";
import schema from "../runtime/contracts/prism.schema.json" with { type: "json" };
import { initialDocument } from "../runtime/src/document.mjs";
test("the public JSON Schema compiles independently and accepts the shipped example", () => {
  const validate = new Ajv2020({ strict: true }).compile(schema);
  const project = initialDocument();
  assert.equal(validate(project), true, JSON.stringify(validate.errors));
  project.assets.push({
    id: "ref",
    path: "../photo.png",
    rights: "owned",
    redistribute: true,
    sha256: "a".repeat(64),
  });
  assert.equal(validate(project), false);
  assert.equal(validate.errors[0].instancePath, "/assets/0/path");
});
