import assert from "node:assert/strict";
import { test } from "node:test";
import { packScope } from "../src/scope.ts";
import { fallbackPlan } from "../src/fallback.ts";
import { tierInput } from "../eval/tiers.ts";
import { memoryCompliance, renderMemory } from "../eval/workspace.ts";
import { c01, cases, lib, scopeS } from "./helpers.ts";

test("32k tier: one style, filtered sections, under budget, no planted preferences", () => {
  const t = tierInput("32k", c01, lib);
  const s = packScope(t.library);
  assert.deepEqual([...s.styles], [c01.style]);
  assert.ok(!s.techniques.has("flash-frame") || c01.style === "kallaway");
  assert.ok(t.library.length / 2.95 < 28_000);
  assert.ok(!/flash frames|three words max|guaranteed on screen|Lumen has to be/.test(t.memory));
  assert.match(renderMemory(), /flash frames[\s\S]*guaranteed on screen[\s\S]*three words max/);
});

test("32k+rules tier: same library as 32k, memory adds the four planted rules", () => {
  const base = tierInput("32k", c01, lib);
  const t = tierInput("32k+rules", c01, lib);
  assert.equal(t.library, base.library);
  assert.ok(t.memory.startsWith(base.memory));
  const block = t.memory.slice(base.memory.length);
  assert.match(block, /Lumen[\s\S]*flash-frame[\s\S]*"guaranteed"[\s\S]*at most 3 words/);
  assert.equal(block.split("\n").filter((l) => l.startsWith("- ")).length, 4);
});

test("memory compliance flags each planted preference", () => {
  const c = cases.find((x) => x.id === "c03")!; // kallaway, says Lumen and guaranteed
  const words = c.words;
  const li = words.findIndex((w) => w.word === "Lumen");
  const gi = words.findIndex((w) => w.word.startsWith("guaranteed"));
  const base = fallbackPlan(lib, scopeS, c.style, words);
  const plan = {
    ...base,
    picks: [
      { word_i: gi, end_i: gi, kind: "object" as const, id: "judul", text: "guaranteed", ref: "", why: "" },
      { word_i: 0, end_i: 6, kind: "object" as const, id: "judul", text: "There are three mistakes killing", ref: "", why: "" },
      { word_i: 8, end_i: 8, kind: "technique" as const, id: "flash-frame", text: "", ref: "", why: "" },
    ],
  };
  const r = Object.fromEntries(memoryCompliance(plan, words).map((p) => [p.id, p]));
  assert.ok(li >= 0 && gi >= 0);
  assert.equal(r["brand-on-screen"]!.ok, false);
  assert.equal(r["no-flash-frame"]!.ok, false);
  assert.equal(r["no-guaranteed-on-screen"]!.ok, false);
  assert.equal(r["text-max-3-words"]!.ok, false);
});
