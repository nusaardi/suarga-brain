import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPlan } from "../src/check.ts";
import { fallbackPlan } from "../src/fallback.ts";
import { packScope } from "../src/scope.ts";
import { translate } from "../src/translate.ts";
import { TIERS, tierInput } from "../eval/tiers.ts";
import { cases, lib, scopeS } from "./helpers.ts";

test("the automatic plan passes the checker for all 20 cases on pack S", () => {
  for (const c of cases) {
    const p = fallbackPlan(lib, scopeS, c.style, c.words);
    const r = checkPlan(p, { lib, scope: scopeS, words: c.words, style: c.style });
    assert.deepEqual(r.errors, [], `${c.id} ${c.style}`);
    assert.ok(translate(p, c.words, lib).items.length > 0);
  }
});

test("the automatic plan passes on every eval size", () => {
  for (const c of cases.slice(0, 6))
    for (const t of TIERS) {
      const scope = packScope(tierInput(t, c, lib).library);
      const r = checkPlan(fallbackPlan(lib, scope, c.style, c.words), { lib, scope, words: c.words, style: c.style });
      assert.deepEqual(r.errors, [], `${c.id} ${t}`);
    }
});

test("all six styles are covered by the first six cases", () => {
  assert.equal(new Set(cases.slice(0, 6).map((c) => c.style)).size, 6);
  assert.equal(cases.length, 20);
});
