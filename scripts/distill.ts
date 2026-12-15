// Training data for a small local model, distilled from the stored Savant plans. Offline: reads
// runs/eval/*-plans.jsonl, writes runs/distill/{train,val,synthetic}.jsonl and stats.json.
//   node scripts/distill.ts [--tokenizer path/to/tokenizer.json]
//
// Each example is chat `messages`: system = the style's compact catalog, user = client rules + task + job,
// assistant = the plan as t1-compact (src/compact-prompt.ts builds the same prompt for the eval). A plan is
// kept only when, after grammarSafe, it parses back unchanged, the grammar accepts every line, the checker
// passes it against the production 200k scope, and it follows every client rule that applies. One example
// per job (best tier first); the split is fixed by the job hash (mod 10 = 0 goes to val). Automatic
// (fallback) plans go to a separate file marked synthetic, so they can be mixed in or left out on purpose.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { findTokenizer } from "../src/bpe.ts";
import { checkPlan } from "../src/check.ts";
import { compactCatalog, compactLibrary, compactMessages, grammarSafe } from "../src/compact-prompt.ts";
import { parseCompact, serializeCompact } from "../src/contracts/t1-compact.ts";
import type { EditPlan } from "../src/contracts/t1-plan.ts";
import { ROOT } from "../src/env.ts";
import { fallbackPlan } from "../src/fallback.ts";
import { compactLineErrors } from "../src/grammar.ts";
import { loadLibrary } from "../src/library.ts";
import { jobText } from "../src/plan.ts";
import { checkRules, rulesFollowed } from "../src/rules/check.ts";
import { describeRule, type ClientRule } from "../src/rules/extract.ts";
import { packScope } from "../src/scope.ts";
import { loadCases, type EvalCase } from "../eval/cases.ts";
import { workspaceRules } from "../eval/workspace.ts";

const TIER_PREFERENCE = ["3.5M", "2M", "200k+craft", "200k", "32k+rules", "32k"];

interface Row {
  case: string;
  tier: string;
  plan: EditPlan | null;
  final: EditPlan | null;
  source: string;
}

export interface Example {
  job: string;
  case: string;
  tier: string;
  synthetic?: true;
  messages: { role: "system" | "user" | "assistant"; content: string }[];
}

const lib = loadLibrary();
const pack = compactLibrary();
const scope = packScope(pack);
const cases = new Map(loadCases().map((c) => [c.id, c]));
const rules = workspaceRules(lib.techniques.map((t) => t.id)).rules;
const hashOf = (s: string) => createHash("sha256").update(s).digest("hex");

/** One example, or the reason the plan cannot be one. */
function build(c: EvalCase, plan: EditPlan, rs: ClientRule[]): { example?: Omit<Example, "tier">; reason?: string } {
  if (plan.style !== c.style) return { reason: "style differs from the job" };
  const { ids, text: catalog } = compactCatalog(lib, c.style, pack, scope);
  const safe = grammarSafe(plan, ids).plan;
  const ruleResults = checkRules(safe, rs, c.words);
  // The mem lines name the client rules the plan applies (the small model never sees the 30-video memory).
  safe.memory_used = rs.filter((_, k) => ruleResults[k]!.applies).map(describeRule);
  if (!safe.picks.length) return { reason: "no grammar-allowed picks" };
  const answer = serializeCompact(safe);
  const back = parseCompact(answer);
  if (back.errors.length) return { reason: "does not parse back" };
  if (!isDeepStrictEqual(back.plan, safe)) return { reason: "round trip changes the plan" };
  if (compactLineErrors(answer, ids).length) return { reason: "grammar rejects a line" };
  if (!checkPlan(safe, { lib, scope, words: c.words, style: c.style }).ok) return { reason: "checker rejects it" };
  if (!rulesFollowed(ruleResults)) return { reason: "breaks a client rule" };
  const job = jobText({ id: c.id, style: c.style, words: c.words });
  const messages = [...compactMessages({ catalog, rules: rs, job }), { role: "assistant" as const, content: answer }];
  return { example: { job: hashOf(`${c.style}\n${job}\n${rs.map(describeRule).join("\n")}`), case: c.id, messages: messages as Example["messages"] } };
}

const dir = join(ROOT, "runs/eval");
const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith("-plans.jsonl")) : [];
const rows: Row[] = files.flatMap((f) => readFileSync(join(dir, f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Row));

const reasons = new Map<string, number>();
const count = (r: string) => reasons.set(r, (reasons.get(r) ?? 0) + 1);
const byJob = new Map<string, Example>();
let candidates = 0;
for (const row of rows) {
  const c = cases.get(row.case);
  const plans = [row.plan, row.source === "model" && !isDeepStrictEqual(row.final, row.plan) ? row.final : null].filter((p): p is EditPlan => !!p?.picks);
  if (!row.plan) count("no plan stored (call error or unparsable answer)");
  for (const plan of plans) {
    candidates++;
    if (!c) {
      count("case not found");
      continue;
    }
    const r = build(c, plan, rules);
    if (!r.example) {
      count(r.reason!);
      continue;
    }
    const ex: Example = { ...r.example, tier: row.tier };
    const prev = byJob.get(ex.job);
    const rank = (t: string) => (TIER_PREFERENCE.indexOf(t) + 1 || 99);
    if (!prev || rank(ex.tier) < rank(prev.tier)) byJob.set(ex.job, ex);
    count(prev ? "duplicate job (kept one per job)" : "kept");
  }
}
// "kept" counts the first plan per job; the dedup line counts the rest. Recount so kept = examples written.
reasons.set("duplicate job (kept one per job)", (reasons.get("duplicate job (kept one per job)") ?? 0) + (reasons.get("kept") ?? 0) - byJob.size);
reasons.set("kept", byJob.size);

const examples = [...byJob.values()].sort((a, b) => a.case.localeCompare(b.case));
const isVal = (e: Example) => parseInt(e.job.slice(0, 8), 16) % 10 === 0;
const train = examples.filter((e) => !isVal(e));
const val = examples.filter(isVal);

const synthetic: Example[] = [];
for (const c of cases.values()) {
  const r = build(c, fallbackPlan(lib, scope, c.style, c.words), []);
  if (r.example) synthetic.push({ ...r.example, tier: "fallback", synthetic: true });
  else count(`synthetic: ${r.reason}`);
}

const out = join(ROOT, "runs/distill");
mkdirSync(out, { recursive: true });
const write = (name: string, xs: Example[]) => writeFileSync(join(out, name), xs.map((x) => JSON.stringify(x)).join("\n") + (xs.length ? "\n" : ""));
write("train.jsonl", train);
write("val.jsonl", val);
write("synthetic.jsonl", synthetic);

const { path: tokPath, tokenizer } = findTokenizer();
const size = (xs: Example[]) => {
  const part = (role: string) => xs.flatMap((x) => x.messages.filter((m) => m.role === role).map((m) => m.content));
  const chars = (ss: string[]) => ss.reduce((n, s) => n + s.length, 0);
  const tokens = (ss: string[]) => (tokenizer ? ss.reduce((n, s) => n + tokenizer.count(s), 0) : null);
  return {
    examples: xs.length,
    chars: { system: chars(part("system")), user: chars(part("user")), assistant: chars(part("assistant")) },
    tokens: tokenizer ? { system: tokens(part("system")), user: tokens(part("user")), assistant: tokens(part("assistant")) } : null,
  };
};
const stats = {
  at: new Date().toISOString(),
  sources: files,
  rows: rows.length,
  candidates,
  reasons: Object.fromEntries([...reasons].sort((a, b) => b[1] - a[1])),
  rules: rules.map(describeRule),
  tokenizer: tokenizer ? tokPath : `none (${tokPath} not found; token counts skipped)`,
  train: size(train),
  val: size(val),
  synthetic: size(synthetic),
  byTier: Object.fromEntries(TIER_PREFERENCE.map((t) => [t, examples.filter((e) => e.tier === t).length]).filter(([, n]) => n)),
  byStyle: Object.fromEntries([...new Set(examples.map((e) => cases.get(e.case)!.style))].sort().map((s) => [s, examples.filter((e) => cases.get(e.case)!.style === s).length])),
};
writeFileSync(join(out, "stats.json"), JSON.stringify(stats, null, 2) + "\n");

console.log(`${rows.length} stored rows, ${candidates} candidate plans -> ${train.length} train, ${val.length} val, ${synthetic.length} synthetic`);
for (const [r, n] of Object.entries(stats.reasons)) console.log(`  ${String(n).padStart(4)}  ${r}`);
for (const k of ["train", "val", "synthetic"] as const) {
  const s = stats[k];
  console.log(`${k}: ${s.examples} examples, assistant ${s.chars.assistant.toLocaleString("en-US")} chars${s.tokens ? ` / ${s.tokens.assistant!.toLocaleString("en-US")} tokens` : ""}, prompt ${(s.chars.system + s.chars.user).toLocaleString("en-US")} chars${s.tokens ? ` / ${(s.tokens.system! + s.tokens.user!).toLocaleString("en-US")} tokens` : ""}`);
}
console.log(`by tier ${JSON.stringify(stats.byTier)}; by style ${JSON.stringify(stats.byStyle)}`);
console.log(`tokenizer: ${stats.tokenizer}`);
console.log(`wrote ${out}`);
