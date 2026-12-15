import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseCompact, serializeCompact } from "../src/contracts/t1-compact.ts";
import type { EditPlan } from "../src/contracts/t1-plan.ts";
import { ROOT } from "../src/env.ts";
import { fallbackPlan } from "../src/fallback.ts";
import { compactGrammar, enumSchema, outsideGrammar, styleIds } from "../src/grammar.ts";
import { NO_TEMPLATE } from "../src/renderable.ts";
import { validate } from "../src/schema.ts";
import { c01, cases, lib, scopeS } from "./helpers.ts";

const sample: EditPlan = {
  style: "kallaway",
  format_id: "talking-head",
  hook_formula: "",
  memory_used: ["keep captions short"],
  picks: [
    { word_i: 0, end_i: 6, kind: "object", id: "pita-judul", text: 'Say "no" # twice', ref: "", why: "hook headline" },
    { word_i: 7, end_i: 7, kind: "technique", id: "slow-push-in", text: "", ref: "c03-03", why: "" },
  ],
};

test("compact: one line per pick, round trip keeps every field", () => {
  const txt = serializeCompact(sample, { why: true });
  assert.equal(txt, 'style kallaway\nformat talking-head\nmem keep captions short\n0-6 o pita-judul "Say \\"no\\" # twice" # hook headline\n7 t slow-push-in r:c03-03\n');
  const back = parseCompact(txt);
  assert.deepEqual(back.errors, []);
  const { why: _w, ...second } = sample.picks[1]!;
  assert.deepEqual(back.plan, { ...sample, picks: [sample.picks[0], second] });
  const lean = parseCompact(serializeCompact(sample)).plan;
  assert.ok(lean.picks.every((p) => !("why" in p)));
});

test("compact: tolerant reader, errors name the line", () => {
  const r = parseCompact("```\r\nstyle brooks\r\nformat x\r\n\r\n  3-5   o kata-kunci \"big\"  \r\nnonsense here\n12 q foo\n```");
  assert.equal(r.plan.style, "brooks");
  assert.equal(r.plan.picks.length, 1);
  assert.deepEqual(r.plan.picks[0], { word_i: 3, end_i: 5, kind: "object", id: "kata-kunci", text: "big", ref: "" });
  assert.match(r.errors.join("\n"), /line 6: not a pick line/);
  assert.match(r.errors.join("\n"), /line 7: not a pick line/);
  assert.deepEqual(parseCompact("").errors, ["missing the style line", "no pick lines"]);
  assert.throws(() => serializeCompact({ ...sample, picks: [{ ...sample.picks[0]!, id: "two words" }] }), /cannot be written/);
});

test("compact: every stored Savant plan survives the round trip and is shorter", () => {
  const file = join(ROOT, "runs/eval/subq-savant-1.4-plans.jsonl");
  const plans: EditPlan[] = existsSync(file)
    ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => (JSON.parse(l) as { plan: EditPlan }).plan).filter((p) => p?.picks)
    : [fallbackPlan(lib, scopeS, c01.style, c01.words)];
  let json = 0;
  let compact = 0;
  for (const plan of plans) {
    const norm = { ...plan, memory_used: (plan.memory_used ?? []).map((m) => m.replace(/\s+/g, " ").trim()).filter(Boolean), picks: plan.picks.map((p) => ({ ...p, why: (p.why ?? "").replace(/\s+/g, " ").trim() })) };
    const txt = serializeCompact(plan, { why: true });
    const back = parseCompact(txt);
    assert.deepEqual(back.errors, []);
    assert.deepEqual({ ...back.plan, picks: back.plan.picks.map((p) => ({ ...p, why: p.why ?? "" })) }, norm);
    json += JSON.stringify({ ...plan, picks: plan.picks.map(({ why: _w, ...p }) => p) }).length;
    compact += serializeCompact(plan).length;
  }
  assert.ok(compact < json * 0.6, `compact ${compact} chars vs JSON ${json}`);
});

test("grammar: ids come from the checker's rules, the fallback plan fits them", () => {
  const ids = styleIds(lib, c01.style, scopeS);
  const info = lib.styles[c01.style]!;
  for (const r of info.rejected) assert.ok(!ids.objects.includes(r));
  for (const d of info.deny) assert.ok(!ids.techniques.includes(d));
  const plan = fallbackPlan(lib, scopeS, c01.style, c01.words);
  assert.deepEqual(outsideGrammar(plan.picks, ids), []);
  const g = compactGrammar(ids);
  assert.match(g, new RegExp(`^root ::= "style ${c01.style}\\\\n" format`));
  assert.match(g, /^objid ::= ".+"( \| ".+")*$/m);
  assert.match(g, /^text ::= " \\"" \[\^"\\\\\\n\]\{1,60\} "\\""$/m);
  assert.equal(compactGrammar(ids), g, "stable");
  const schema = enumSchema(ids);
  assert.deepEqual(validate(schema, plan), []);
  assert.match(validate(schema, { ...plan, picks: [{ ...plan.picks[0]!, id: "made-up" }] }).join(), /not one of the allowed values/);
  assert.throws(() => styleIds(lib, "no-such-style", scopeS), /not in the library/);
});

test("grammar: objects without a render template are left out, every fallback plan still fits", () => {
  for (const [style, ids] of Object.entries(NO_TEMPLATE)) {
    const all = lib.styles[style]!.objects.map((o) => o.id);
    for (const id of ids) assert.ok(all.includes(id), `${style} ${id} is in the catalog`);
    const g = styleIds(lib, style, scopeS);
    assert.deepEqual(g.objects.filter((id) => ids.includes(id)), []);
    assert.deepEqual(styleIds(lib, style, scopeS, { allObjects: true }).objects.filter((id) => ids.includes(id)).sort(), [...ids].filter((id) => !lib.styles[style]!.rejected.includes(id)).sort());
  }
  for (const c of cases) assert.deepEqual(outsideGrammar(fallbackPlan(lib, scopeS, c.style, c.words).picks, styleIds(lib, c.style, scopeS)), [], c.id);
});
