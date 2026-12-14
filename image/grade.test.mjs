import assert from "node:assert/strict";
import { test } from "node:test";
import { validateGrade, grade } from "./grade.mjs";
import { adjust } from "./adjust.mjs";

const row = (...pixels) => ({ data: Buffer.from(pixels.flat()), width: pixels.length, height: 1 });
const alpha = (...bytes) => row(...bytes.map((a) => [7, 42, 0, a]));
const blue = [0, 0, 255, 255];
const red = [255, 0, 0, 255];
const black = [0, 0, 0, 255];
const white = [255, 255, 255, 255];
const darken = { id: "deepen", mask: "fabric", hsl: { center: 240, width: 45, lightness: -0.2 } };

test("HSL darkens selected blue only and bypass restores the immutable source", () => {
  const source = row(blue, red, blue);
  const masks = { fabric: alpha(255, 255, 0) };
  const enabled = grade(source, [darken], masks);
  assert.deepEqual(enabled, row([0, 0, 153, 255], red, blue));
  assert.deepEqual(grade(source, [{ ...darken, enabled: false }], masks), source);
  assert.deepEqual(grade(source, [{ ...darken, opacity: 0 }], masks), source);
  assert.deepEqual(grade(source, [darken], masks), enabled);
  assert.deepEqual(source, row(blue, red, blue));
  assert.deepEqual(masks.fabric, alpha(255, 255, 0));
});

test("hue wraps around red, has half-strength halfway out, and skips gray and edge hues", () => {
  const gray = [64, 64, 64, 255];
  const yellow = [255, 255, 0, 255];
  const stack = [{ id: "tint", hsl: { center: 360, width: 60, hue: -120 } }];
  assert.deepEqual(grade(row(red, yellow, gray), stack), row(blue, yellow, gray));
  const half = [{ id: "fade", hsl: { center: 30, width: 60, hue: 120 } }];
  assert.deepEqual(grade(row(red), half), row(yellow));
  const desaturate = [{ id: "neutral", hsl: { center: 300, width: 10, saturation: -1 } }];
  assert.deepEqual(grade(row([255, 0, 255, 42]), desaturate), row([128, 128, 128, 42]));
});

test("coverage and opacity blend in sRGB, lock wins even with fractional alpha", () => {
  const source = row(black, black, [0, 0, 0, 128], [5, 6, 7, 0], black);
  const stack = [
    {
      id: "lift",
      opacity: 0.5,
      mask: "area",
      curve: [
        [0, 1],
        [1, 1],
      ],
    },
  ];
  const output = grade(
    source,
    stack,
    { area: alpha(255, 128, 255, 255, 255) },
    alpha(0, 0, 0, 0, 1),
  );
  assert.deepEqual(
    output,
    row([128, 128, 128, 255], [64, 64, 64, 255], [128, 128, 128, 128], [5, 6, 7, 0], black),
  );
});

test("shadow and highlight lift weight black and white independently", () => {
  assert.deepEqual(
    grade(row(black, white), [{ id: "lift", shadows: 1 }]),
    row([89, 89, 89, 255], white),
  );
  assert.deepEqual(
    grade(row(black, white), [{ id: "rolloff", highlights: -1 }]),
    row(black, [166, 166, 166, 255]),
  );
});

test("master curve interpolates channel values and stack order determines the result", () => {
  const stack = [
    {
      id: "contrast",
      curve: [
        [0, 0],
        [0.5, 0.25],
        [1, 1],
      ],
    },
    {
      id: "invert",
      curve: [
        [0, 1],
        [1, 0],
      ],
    },
  ];
  const source = row([64, 160, 240, 13]);
  const normal = grade(source, stack);
  assert.deepEqual(normal, row([223, 142, 22, 13]));
  assert.deepEqual(grade(grade(source, [stack[0]]), [stack[1]]), normal);
  assert.notDeepEqual(grade(source, [...stack].reverse()), normal);
});

test("zero controls and identity curve preserve all channel values, exposure matches photo editing", () => {
  const source = row(...Array.from({ length: 256 }, (_, i) => [i, 255 - i, i % 33, 75]));
  const identity = {
    id: "identity",
    temperature: 0,
    exposure: 0,
    curve: [
      [0, 0],
      [1, 1],
    ],
    hsl: { center: 45, width: 180, hue: 0 },
  };
  assert.deepEqual(grade(source, []), source);
  assert.deepEqual(grade(source, [identity]), source);
  const expected = { ...source, data: Buffer.from(source.data) };
  const options = { exposure: 0.8, temperature: 0.22 };
  adjust(expected, options);
  assert.deepEqual(grade(source, [{ id: "warm", ...options }]), expected);
});

test("validate the complete stack before reading masks or processing any pixels", () => {
  assert.deepEqual(validateGrade([darken, { ...darken, id: "second" }]), ["fabric"]);
  for (const [stack, field] of [
    [null, "stack"],
    [Array(33).fill(darken), "stack"],
    [[darken, darken], "stack.1.id"],
    [[{ ...darken, mask: "../not-an-id" }], "stack.0.mask"],
    [[{ ...darken, enabled: 1 }], "stack.0.enabled"],
    [[{ ...darken, enabled: false, unsupported: 1 }], "stack.0.unsupported"],
    [[{ ...darken, opacity: NaN }], "stack.0.opacity"],
    [[{ ...darken, temperature: -1.01 }], "stack.0.temperature"],
    [[{ ...darken, exposure: "1" }], "stack.0.exposure"],
    [[{ ...darken, hsl: { center: 360, width: 0 } }], "stack.0.hsl.width"],
    [[{ ...darken, hsl: { center: 0, width: 90, saturation: 1.2 } }], "stack.0.hsl.saturation"],
    [
      [
        {
          ...darken,
          curve: [
            [0, 0],
            [0, 1],
            [1, 1],
          ],
        },
      ],
      "stack.0.curve.1",
    ],
    [
      [
        {
          ...darken,
          curve: [
            [0, 0],
            [0.8, 1],
          ],
        },
      ],
      "stack.0.curve.1",
    ],
    [
      [
        {
          ...darken,
          curve: [
            [0, 0],
            [1, 1.3],
          ],
        },
      ],
      "stack.0.curve.1",
    ],
  ])
    assert.throws(() => validateGrade(stack), { code: "invalid_field", field });
  const source = row(blue, blue);
  const error = { code: "invalid_mask", field: "mask.fabric" };
  assert.throws(() => grade(source, [darken]), error);
  assert.throws(() => grade(source, [darken], { fabric: alpha(255) }), error);
  assert.throws(() => grade(source, [], {}, alpha(255)), { code: "invalid_mask", field: "lock" });
  assert.deepEqual(source, row(blue, blue));
});
