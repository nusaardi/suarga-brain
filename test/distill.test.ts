// Distillation set (src/distill.ts, scripts/distill.ts) on a made-up mini library, plus the real compile
// fixtures when a suarga checkout is given: SUARGA_RENDER_SPEC=<suarga>/packages/render-spec npm test
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { checkPlan } from "../src/check.ts";
import { catalogText, compactMessages, compactTarget, compactTranscript, COMPACT_SYSTEM, styleCatalog } from "../src/compact-job.ts";
import { parseCompact } from "../src/contracts/t1-compact.ts";
import type { EditPlan, Pick } from "../src/contracts/t1-plan.ts";
import { distill, splitOf, tokenStats, toJsonl, type DistillInput } from "../src/distill.ts";
import { libraryFromIndex, readCatalogDir, scopeFromIndex, type PackIndex } from "../src/pack-index.ts";
import { extractRules } from "../src/rules/extract.ts";
import { wordsFromText } from "../src/transcript.ts";
import { clientComments } from "../eval/workspace.ts";
import { fixtureInputs, planRowInputs, readFixtures, report } from "../scripts/distill.ts";
import { MINI_CATALOGS, MINI_INDEX } from "./fixtures/mini-library.ts";

const ctx = libraryFromIndex(MINI_INDEX, MINI_CATALOGS);
const words = wordsFromText("Lumen saves you ten hours a week. Here is how it works. Start with one list, then add a second list.", 7);
const rules = extractRules(clientComments());
const pk = (word_i: number, end_i: number, id: string, text = "", kind: Pick["kind"] = "object", extra: Partial<Pick> = {}): Pick => ({ word_i, end_i, kind, id, text, ref: "", ...extra });
const plan = (picks: Pick[], extra: Partial<EditPlan> = {}): EditPlan => ({ style: "demo-a", format_id: "listicle", hook_formula: "H1", memory_used: [], picks, ...extra });
const good = plan([pk(0, 0, "title", "Lumen"), pk(2, 4, "number", 'ten "hours"\\'), pk(7, 9, "push-in", "", "technique"), pk(13, 16, "label", "one list")]);
const input = (id: string, p: EditPlan, over: Partial<DistillInput> = {}): DistillInput => ({ id, style: "demo-a", words, plan: p, source: "model", origin: "test", rules, ...over });

test("pack index: library and scope from ids only", () => {
  const { lib, scope } = ctx;
  assert.deepEqual(Object.keys(lib.styles), ["demo-a"], "a style without a catalog is left out");
  assert.deepEqual(lib.styles["demo-a"]!.objects.map((o) => o.id), ["title", "number", "label", "broll"]);
  assert.deepEqual(lib.styles["demo-a"]!.rejected, ["broll"]);
  assert.deepEqual(lib.techniques.map((t) => t.id), ["flash-frame", "hold-still", "not-in-pack", "push-in"]);
  assert.deepEqual([...scope.styles], ["demo-a"]);
  assert.deepEqual([...scopeFromIndex(MINI_INDEX).styles], ["demo-a", "no-catalog"]);
  assert.ok(!scope.techniques.has("not-in-pack"));
  assert.deepEqual(checkPlan(compactTarget(good).plan, { ...ctx, words, style: "demo-a" }).errors, []);
});

test("compact prompt: catalog without rejected, internal or denied ids; rules; indexed transcript", () => {
  const cat = styleCatalog(ctx.lib, "demo-a", ctx.scope);
  assert.deepEqual(cat.objects.map((o) => o.id), ["label", "number", "title"]);
  assert.deepEqual(cat.techniques, ["push-in", "hold-still"], "preferred first, denied and out-of-pack left out");
  assert.match(cat.objects[1]!.use, /^One "big" number with its unit, counting up from zero while the…$/);
  const text = catalogText(cat);
  assert.match(text, /^style demo-a\nobjects \(o\):\nlabel\nnumber - One/);
  assert.match(text, /\ntechniques \(t\): push-in hold-still\nformats: listicle story\nhooks: H1 H2$/);
  assert.equal(compactTranscript(words.slice(0, 7)).split("\n")[0], `s1 ${words[0]!.start.toFixed(1)}-${words[6]!.end.toFixed(1)} 0:Lumen 1:saves 2:you 3:ten 4:hours 5:a 6:week.`);
  const [sys, user] = compactMessages({ job: { style: "demo-a", words, notes: "keep  it\nshort" }, rules, catalog: cat });
  assert.equal(sys!.content, COMPACT_SYSTEM);
  assert.doesNotMatch(COMPACT_SYSTEM, /r:<|mem </);
  assert.match(user!.content, /^=== CATALOG ===\nstyle demo-a\n[\s\S]*\n\n=== CLIENT RULES ===\n- must_show lumen: [\s\S]*- max_words 3: [^\n]*\n\n=== JOB ===\nstyle demo-a\nnotes keep it short\ns1 /);
  const none = compactMessages({ job: { style: "demo-a", words }, rules: [], catalog: cat })[1]!.content;
  assert.match(none, /=== CLIENT RULES ===\nnone\n/);
});

test("compact target: no why, refs or mem; quotes and backslashes made writable by the grammar", () => {
  const p = plan([pk(0, 0, "title", ' Say "no"\\now\n', "object", { why: "hook", ref: "r-01" }), pk(1, 1, "label", "x".repeat(30) + " " + "y".repeat(40))], { memory_used: ["brand on screen"] });
  const t = compactTarget(p);
  assert.equal(t.normalized, 2);
  assert.deepEqual(t.plan.memory_used, []);
  assert.deepEqual(t.plan.picks[0], { word_i: 0, end_i: 0, kind: "object", id: "title", text: "Say 'no' now", ref: "" });
  assert.equal(t.plan.picks[1]!.text, "x".repeat(30));
  for (const q of t.plan.picks) assert.match(q.text, /^[^"\\\n]{0,60}$/);
});

test("distill: keeps what would pass at test time, drops the rest with a reason", () => {
  const inputs: DistillInput[] = [
    input("good", good),
    input("good-again", good),
    input("unknown-id", plan([pk(0, 0, "made-up", "Lumen")])),
    input("rejected", plan([pk(0, 0, "title", "Lumen"), pk(1, 1, "broll")])),
    input("denied", plan([pk(0, 0, "title", "Lumen"), pk(1, 1, "flash-frame", "", "technique")])),
    input("bad-format", { ...good, format_id: "nope" }),
    input("unspoken", plan([pk(0, 0, "title", "Lumen"), pk(1, 2, "label", "banana")])),
    input("long-text", plan([pk(0, 6, "title", "Lumen saves you ten hours")])),
    input("empty", plan([])),
    input("other-style", good, { style: "no-catalog" }),
    input("fallback", plan([pk(0, 0, "title", "Lumen"), pk(10, 12, "label", "how it works")], { hook_formula: "" }), { source: "fallback", origin: "fallback" }),
    input("other-job", good, { words: wordsFromText("Lumen saves you ten hours every single week. Here is how it works now. Start with one list, then add a second list.", 9) }),
  ];
  const r = distill(inputs, ctx);
  const s = r.stats;
  assert.deepEqual(s.dropped, { grammar: 4, checker: 1, rule: 1, roundtrip: 0, duplicate: 1, no_picks: 1, style: 1 });
  assert.match(s.dropSamples.grammar!.join("\n"), /unknown-id: object made-up[\s\S]*rejected: object broll[\s\S]*denied: technique flash-frame[\s\S]*bad-format: format nope/);
  assert.match(s.dropSamples.checker![0]!, /^unspoken: .*"banana"/);
  assert.match(s.dropSamples.rule![0]!, /^long-text: client rule max_words 3/);
  assert.equal(s.written.synthetic, 1);
  assert.equal(r.synthetic[0]!.synthetic, true);
  assert.equal(r.synthetic[0]!.meta.id, "fallback");
  const real = [...r.train, ...r.val];
  assert.deepEqual(real.map((e) => e.meta.id).sort(), ["good", "other-job"]);
  assert.equal(s.written.train + s.written.val, 2);
  assert.equal(s.normalizedTexts, 2, "the quoted text in good and other-job");
  for (const e of [...real, ...r.synthetic]) {
    assert.deepEqual(e.messages.map((m) => m.role), ["system", "user", "assistant"]);
    const answer = e.messages[2]!.content;
    const back = parseCompact(answer);
    assert.deepEqual(back.errors, []);
    for (const line of answer.trim().split("\n").slice(1)) assert.match(line, /^(format \S+|hook \S+|\d+(-\d+)? (o|t) [^\s"#]+( "[^"\\\n]{1,60}")?)$/, line);
    const userHash = createHash("sha256").update(e.messages[1]!.content).digest("hex");
    assert.equal(e.meta.split, splitOf(userHash));
    assert.equal(e.meta.hash, createHash("sha256").update(`${e.messages[1]!.content}\n\u0000\n${answer}`).digest("hex"));
    assert.ok(e.meta.tokens.prompt > 100 && e.meta.tokens.assistant > 5);
  }
  assert.match(real.find((e) => e.meta.id === "good")!.messages[2]!.content, /^style demo-a\nformat listicle\nhook H1\n0 o title "Lumen"\n2-4 o number "ten 'hours'"\n7-9 t push-in\n13-16 o label "one list"\n$/);
  const lines = toJsonl(r.synthetic).split("\n");
  assert.equal(lines.length, 2);
  assert.equal(JSON.parse(lines[0]!).synthetic, true);
  assert.equal(toJsonl([]), "");
  assert.match(report(r), /^inputs 12; dropped: grammar 4, checker 1, rule 1, duplicate 1, no_picks 1, style 1; on-screen texts normalised for the grammar: 2\ntrain/);
});

test("split: hash mod 10, so about a tenth goes to val and a job never straddles", () => {
  const n = 2000;
  let val = 0;
  for (let i = 0; i < n; i++) if (splitOf(createHash("sha256").update(`job ${i}`).digest("hex")) === "val") val++;
  assert.ok(val > n * 0.07 && val < n * 0.13, `${val} of ${n}`);
  assert.equal(splitOf("0000000a"), "val");
  assert.equal(splitOf("0000000b"), "train");
  assert.deepEqual(tokenStats([]), { n: 0, mean: 0, p50: 0, p95: 0, max: 0, sum: 0 });
  assert.deepEqual(tokenStats([5, 1, 3, 2, 4]), { n: 5, mean: 3, p50: 3, p95: 5, max: 5, sum: 15 });
});

test("script inputs: fixture sources and eval plan rows", () => {
  const fx = fixtureInputs([
    { id: "c03-kallaway", style: "kallaway", source: "savant-200k", words, plan: good },
    { id: "g-brooks-steps", style: "brooks", source: "fallback", words, plan: good },
    { id: "md-cards", style: "motion-demo", source: "synthetic", words, plan: good },
  ]);
  assert.deepEqual(fx.map((x) => [x.id, x.source, x.rules.length]), [["c03-kallaway", "model", 4], ["g-brooks-steps", "fallback", 0], ["md-cards", "fallback", 0]]);
  const rows = planRowInputs(
    [
      { case: "c01", tier: "200k", plan: good, final: good, source: "model" },
      { case: "c02", tier: "32k", plan: good, final: good, source: "model" },
      { case: "c03", tier: "200k", plan: null, final: good, source: "fallback" },
      { case: "c04", tier: "200k", plan: good, final: null },
      { case: "c99", tier: "200k", plan: good, final: good, source: "model" },
    ],
    ["200k"],
  );
  assert.deepEqual(rows.map((x) => [x.id, x.style, x.source, x.origin]), [["c01@200k", "ali-abdaal", "model", "eval:200k"], ["c03@200k", "kallaway", "fallback", "eval:200k"]]);
});

const RS = process.env.SUARGA_RENDER_SPEC;
test("real compile fixtures (SUARGA_RENDER_SPEC)", { skip: !RS || !existsSync(join(RS ?? "", "test/fixtures/brain/pack-index.json")) ? "set SUARGA_RENDER_SPEC=<suarga>/packages/render-spec" : false }, async () => {
  const { readFileSync } = await import("node:fs");
  const real = libraryFromIndex(JSON.parse(readFileSync(join(RS!, "test/fixtures/brain/pack-index.json"), "utf8")) as PackIndex, readCatalogDir(join(RS!, "src/catalog")));
  const fixtures = readFixtures(join(RS!, "test/fixtures/compile"));
  assert.equal(fixtures.length, 40);
  const r = distill(fixtureInputs(fixtures), real);
  assert.ok(r.train.length + r.val.length >= 15, report(r));
  assert.ok(r.synthetic.length >= 15, report(r));
  assert.equal(r.stats.dropped.grammar + r.stats.dropped.checker + r.stats.dropped.roundtrip, 0, report(r));
  for (const e of [...r.train, ...r.val, ...r.synthetic]) {
    const p = parseCompact(e.messages[2]!.content).plan;
    const f = fixtures.find((x) => x.id === e.meta.id)!;
    assert.deepEqual(checkPlan(p, { ...real, words: f.words, style: f.style }).errors, []);
  }
});
