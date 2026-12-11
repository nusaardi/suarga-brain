import assert from "node:assert/strict";
import { test } from "node:test";
import { T1_SCHEMA } from "../src/contracts/t1-plan.ts";
import { T4_SCHEMA } from "../src/contracts/t4-revision.ts";
import { validate, wireSchema } from "../src/schema.ts";

test("validate catches missing, extra, enum and bound errors", () => {
  const errs = validate(T4_SCHEMA, { ops: [{ op: "explode", pick_n: 1, id: "", word_i: -1, end_i: -1, text: "", knob: "", value: 3, extra: 1 }] });
  assert.ok(errs.some((e) => e.includes("op") && e.includes("allowed")));
  assert.ok(errs.some((e) => e.includes("extra") && e.includes("not allowed")));
  assert.ok(errs.some((e) => e.includes("above 1")));
  assert.ok(validate(T1_SCHEMA, { style: "x" }).some((e) => e.includes("missing")));
});

test("wireSchema strips numeric and length bounds but keeps enums and required", () => {
  const w = JSON.stringify(wireSchema(T4_SCHEMA));
  for (const k of ["minimum", "maximum", "maxLength", "minItems", "maxItems"]) assert.ok(!w.includes(`"${k}"`), k);
  assert.ok(w.includes('"enum"') && w.includes('"required"') && w.includes('"additionalProperties":false'));
});
