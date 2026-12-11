import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPlan } from "../src/check.ts";
import type { EditPlan, Pick } from "../src/contracts/t1-plan.ts";
import { fitPack, packText } from "../src/prompt.ts";
import { packScope } from "../src/scope.ts";
import { c01, lib, scopeS } from "./helpers.ts";

const words = c01.words; // "Most creators plan their week in the wrong order. ..."
const plan = (picks: Partial<Pick>[], over: Partial<EditPlan> = {}): EditPlan => ({
  style: "ali-abdaal",
  format_id: [...scopeS.formats][0]!,
  hook_formula: "",
  picks: picks.map((p) => ({ word_i: 0, end_i: 3, kind: "object", id: "judul-campur", text: "", ref: "", why: "", ...p })),
  memory_used: [],
  ...over,
});
const check = (p: EditPlan, scope = scopeS) => checkPlan(p, { lib, scope, words, style: "ali-abdaal" });

test("a clean plan passes", () => {
  const r = check(plan([{ text: "Most creators plan" }, { word_i: 10, end_i: 12, kind: "technique", id: "hard-cut" }]));
  assert.deepEqual(r.errors, []);
  assert.equal(r.stats.distinctObjects, 1);
  assert.equal(r.stats.distinctTechniques, 1);
});

test("invented ids, denied techniques, bad refs and unspoken words are rejected", () => {
  const r = check(
    plan([
      { id: "mega-title-3d" },
      { kind: "technique", id: "hyper-zoom" },
      { kind: "technique", id: "flash-frame" },
      { ref: "c01-01" },
      { text: "Secret millionaire trick" },
    ]),
  );
  const all = r.errors.join("\n");
  assert.match(all, /not an object in the ali-abdaal catalog/);
  assert.match(all, /"hyper-zoom" is not a technique id/);
  assert.match(all, /"flash-frame" is denied/);
  assert.match(all, /ref "c01-01" is not a reference card in the pack/); // pack S has no references
  assert.match(all, /not spoken here: "secret", "millionaire", "trick"/i);
  assert.equal(r.ok, false);
});

test("a ref is valid once the pack contains references", () => {
  const scope200k = packScope(fitPack(packText("L"), 195_000, 3.3));
  const r = check(plan([{ ref: "c01-01" }]), scope200k);
  assert.deepEqual(r.errors, []);
  assert.equal(r.stats.refsValid, 1);
});

test("digits match spoken number words", () => {
  const i = words.findIndex((w) => w.word === "three");
  const r = check(plan([{ word_i: i, end_i: i + 1, text: "3 steps" }]));
  assert.deepEqual(r.errors, []);
});

test("unknown format and out-of-range words are errors", () => {
  const r = check(plan([{ word_i: 9999, end_i: 9999 }], { format_id: "nope" }));
  assert.ok(r.errors.some((e) => e.includes("format_id")));
  assert.ok(r.errors.some((e) => e.includes("outside the transcript")));
});
