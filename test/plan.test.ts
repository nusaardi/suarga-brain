import assert from "node:assert/strict";
import { test } from "node:test";
import { fallbackPlan } from "../src/fallback.ts";
import { T1_MODES, planEdit, splitParts, type PlanWriter } from "../src/plan.ts";
import type { Message } from "../src/model.ts";
import type { EditPlan } from "../src/contracts/t1-plan.ts";
import { c01, lib, S, scopeS } from "./helpers.ts";

const job = { id: c01.id, style: c01.style, words: c01.words };
const broken: EditPlan = { style: c01.style, format_id: "nope", hook_formula: "", picks: [{ word_i: 0, end_i: 2, kind: "object", id: "fake", text: "invented words", ref: "", why: "" }], memory_used: [] };

test("a broken plan is rejected twice, then the automatic plan is used and passes", async () => {
  const seen: Message[][] = [];
  const writer: PlanWriter = async (m) => (seen.push(m), { plan: broken });
  const r = await planEdit({ job, library: S, lib, writer, mode: T1_MODES.full });
  assert.equal(r.source, "fallback");
  assert.equal(r.attempts.length, 2);
  assert.ok(r.attempts.every((a) => a.check && !a.check.ok));
  assert.equal(r.check.ok, true);
  // Attempt 2 keeps the library bytes and appends the checker's errors at the end of the prompt.
  assert.equal(seen[1]![0]!.content, seen[0]![0]!.content);
  assert.ok(seen[1]![1]!.content.startsWith(seen[0]![1]!.content.trimEnd()));
  assert.match(seen[1]![1]!.content, /rejected by the checker[\s\S]*format_id "nope"/);
});

test("a plan fixed on attempt 2 is used", async () => {
  const good = fallbackPlan(lib, scopeS, c01.style, c01.words);
  const writer: PlanWriter = async (_m, n) => ({ plan: n === 1 ? broken : good });
  const r = await planEdit({ job, library: S, lib, writer, mode: T1_MODES.full });
  assert.equal(r.source, "model");
  assert.equal(r.attempts.length, 2);
});

test("a call error counts as a failed attempt", async () => {
  const writer: PlanWriter = async () => ({ plan: null, error: "timeout" });
  const r = await planEdit({ job, library: S, lib, writer, attempts: 1, mode: T1_MODES.full });
  assert.equal(r.source, "fallback");
  assert.equal(r.attempts[0]!.error, "timeout");
});

test("split mode plans sentence-aligned parts in parallel and merges them into one checked plan", async () => {
  const parts = splitParts(c01.words, 3);
  assert.equal(parts.length, 3);
  assert.equal(parts[0]![0], 0);
  assert.equal(parts[2]![1], c01.words.length - 1);
  for (let k = 1; k < parts.length; k++) assert.equal(parts[k]![0], parts[k - 1]![1] + 1);
  // Every part returns the whole automatic plan; the merge keeps each part's own words only.
  const good = fallbackPlan(lib, scopeS, c01.style, c01.words);
  const seen: string[] = [];
  const writer: PlanWriter = async (m, _n, part) => (seen.push(`${part}:${m[1]!.content.match(/PART \d of \d/)?.[0]}`), { plan: good });
  const r = await planEdit({ job, library: S, lib, writer, attempts: 1, mode: { ...T1_MODES.split!, staggerMs: 0 } });
  assert.equal(r.source, "model");
  assert.deepEqual(seen.sort(), ["1:PART 1 of 3", "2:PART 2 of 3", "3:PART 3 of 3"]);
  assert.equal(r.plan.picks.length, good.picks.length);
  assert.equal(r.plan.format_id, good.format_id);
});
