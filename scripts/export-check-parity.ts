// Writes what the suarga render-spec port of the checker and the fallback planner is held to (no model calls):
// Reads the compile fixtures and writes next to them, in fixtures/brain/:
// - pack-index.json: the id index of the production pack (scripts/prod-pack.ts), ids only, no library text;
// - check-parity.json: for every compile fixture (words + plan), this repo's checkPlan verdict on the plan, on
//   13 deliberately broken copies of it, and the fallbackPlan for its words with that plan's verdict.
// The render-spec test (test/compile-check.test.ts) must reproduce every verdict and plan byte for byte.
//
//   node scripts/export-check-parity.ts <suarga>/packages/render-spec/test/fixtures/compile
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { checkPlan } from "../src/check.ts";
import type { EditPlan, Pick } from "../src/contracts/t1-plan.ts";
import { fallbackPlan } from "../src/fallback.ts";
import { loadLibrary } from "../src/library.ts";
import { packScope } from "../src/scope.ts";
import type { Word } from "../src/transcript.ts";
import { prodBundle } from "./prod-pack.ts";

const dir = process.argv[2];
if (!dir) throw new Error("usage: node scripts/export-check-parity.ts <render-spec>/test/fixtures/compile");
const IN = resolve(dir);
const OUT = join(IN, "..", "brain");
mkdirSync(OUT, { recursive: true });
const lib = loadLibrary();
const bundle = prodBundle();
const scope = packScope(bundle.pack);

/** One fault each: `top` replaces plan fields, `pick` replaces the first pick (the test rebuilds the plan the same way). */
interface Fault {
  fault: string;
  top?: Partial<EditPlan>;
  pick?: Pick;
}
const apply = (plan: EditPlan, f: Fault): EditPlan => ({ ...plan, ...f.top, ...(f.pick ? { picks: [f.pick, ...plan.picks.slice(1)] } : {}) });

/** Broken copies of a plan, one fault each, so every error branch of the checker is compared. */
function broken(plan: EditPlan, style: string, words: Word[]): Fault[] {
  const info = lib.styles[style];
  const first = plan.picks[0];
  const out: Fault[] = [];
  const withPick = (fault: string, p: Partial<Pick>) => first && out.push({ fault, pick: { ...first, ...p } });
  out.push({ fault: "style", top: { style: style === "brooks" ? "kallaway" : "brooks" } });
  out.push({ fault: "format", top: { format_id: "no-such-format" } });
  out.push({ fault: "hook", top: { hook_formula: "ZZ9" } });
  out.push({ fault: "no-picks", top: { picks: [] } });
  withPick("word_i", { word_i: words.length + 4 });
  withPick("end_i", { end_i: first && first.word_i > 0 ? first.word_i - 1 : words.length + 2 });
  withPick("object", { kind: "object", id: "no-such-object" });
  const rejected = info?.rejected[0];
  if (rejected) withPick("rejected", { kind: "object", id: rejected });
  withPick("technique", { kind: "technique", id: "no-such-technique" });
  const denied = info?.deny.find((t) => scope.techniques.has(t));
  if (denied) withPick("denied", { kind: "technique", id: denied });
  withPick("ref", { ref: "zz-99" });
  withPick("unspoken", { text: "quantum zebra" });
  withPick("kind", { kind: "sound" as Pick["kind"] });
  return out;
}

const cases: unknown[] = [];
for (const f of readdirSync(IN).filter((x) => x.endsWith(".json") && /^(c\d\d|g-|md-)/.test(x)).sort()) {
  const fx = JSON.parse(readFileSync(join(IN, f), "utf8")) as { id: string; style: string; words: Word[]; plan: EditPlan };
  const ctx = { lib, scope, words: fx.words, style: fx.style };
  const known = !!lib.styles[fx.style];
  const fallback = known ? fallbackPlan(lib, scope, fx.style, fx.words) : null;
  cases.push({
    id: fx.id,
    check: checkPlan(fx.plan, ctx),
    broken: broken(fx.plan, fx.style, fx.words).map((b) => ({ ...b, check: checkPlan(apply(fx.plan, b), ctx) })),
    fallback,
    fallbackCheck: fallback ? checkPlan(fallback, ctx) : null,
  });
}
writeFileSync(join(OUT, "pack-index.json"), JSON.stringify({ id: bundle.id, sha256: bundle.sha256, ...bundle.index }, null, 1) + "\n");
writeFileSync(join(OUT, "check-parity.json"), JSON.stringify(cases) + "\n");
console.log(`${cases.length} cases -> ${join(OUT, "check-parity.json")} + pack-index.json (${bundle.id} ${bundle.sha256.slice(0, 12)})`);
