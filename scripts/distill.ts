// Distillation set for a small local planner (src/distill.ts): compact-mode chat examples from plans the big
// model got right, plus the fallback plans in a separate synthetic file. No model calls.
//
//   node scripts/distill.ts [--out runs/distill]
//       [--fixtures <render-spec>/test/fixtures/compile]   compile fixtures: savant-200k = model, fallback/synthetic = synthetic
//       [--plans runs/eval/subq-savant-1.4-plans.jsonl]    eval plan rows (default when the file exists), jobs from eval/cases
//       [--tiers 200k,2M]                                  only these sizes from --plans (default: all)
//       [--index <pack-index.json> --catalogs <render-spec>/src/catalog]   ids without the private library
//                                                          (default: packs/out/library.json + the production pack index)
//
// Eval cases (c01-c20) were planned for the Lumen workspace, so their examples carry its standing rules
// (extracted from the client comments by src/rules/extract.ts); other jobs have none.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { ROOT } from "../src/env.ts";
import { prodBundle } from "./prod-pack.ts";
import type { EditPlan } from "../src/contracts/t1-plan.ts";
import { distill, toJsonl, type DistillInput, type DistillResult } from "../src/distill.ts";
import { loadLibrary, type Library } from "../src/library.ts";
import { libraryFromIndex, readCatalogDir, scopeFromIndex, type PackIndex } from "../src/pack-index.ts";
import { extractRules } from "../src/rules/extract.ts";
import type { PackScope } from "../src/scope.ts";
import type { Word } from "../src/transcript.ts";
import { loadCases } from "../eval/cases.ts";
import { clientComments } from "../eval/workspace.ts";

export interface CompileFixture {
  id: string;
  style: string;
  source: string;
  words: Word[];
  plan: EditPlan;
}

const LUMEN = /^c\d\d(-|$)/;

/** Inputs from compile fixtures (one JSON per job, as scripts/export-compile-fixtures.ts writes them). */
export function fixtureInputs(fixtures: readonly CompileFixture[]): DistillInput[] {
  const lumen = extractRules(clientComments());
  return fixtures
    .filter((f) => f.plan?.picks)
    .map((f) => ({
      id: f.id,
      style: f.style,
      words: f.words,
      plan: f.plan,
      source: f.source.startsWith("savant") ? ("model" as const) : ("fallback" as const),
      origin: f.source,
      rules: LUMEN.test(f.id) ? lumen : [],
    }));
}

export function readFixtures(dir: string): CompileFixture[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json") && f !== "techniques.json")
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as CompileFixture)
    .filter((f) => f.plan && Array.isArray(f.words));
}

interface PlanRow {
  case: string;
  tier: string;
  plan: EditPlan | null;
  final?: EditPlan | null;
  source?: "model" | "fallback";
}

/** Inputs from eval plan rows: a model plan that passed (final, source model) is real; a fallback final is synthetic. */
export function planRowInputs(rows: readonly PlanRow[], tiers?: readonly string[]): DistillInput[] {
  const cases = new Map(loadCases().map((c) => [c.id.slice(0, 3), c]));
  const lumen = extractRules(clientComments());
  const out: DistillInput[] = [];
  for (const r of rows) {
    if (tiers && !tiers.includes(r.tier)) continue;
    const c = cases.get(r.case.slice(0, 3));
    const plan = r.final ?? (r.source === "model" ? r.plan : null);
    if (!c || !plan?.picks) continue;
    out.push({ id: `${c.id.slice(0, 3)}@${r.tier}`, style: c.style, words: c.words, plan, source: r.source === "fallback" ? "fallback" : "model", origin: `eval:${r.tier}`, rules: lumen });
  }
  return out;
}

export function report(r: DistillResult): string {
  const s = r.stats;
  const t = (k: "train" | "val" | "synthetic") => {
    const x = s.tokens[k];
    return `${k.padEnd(9)} ${String(s.written[k]).padStart(5)}  prompt mean ${x.prompt.mean} p95 ${x.prompt.p95} max ${x.prompt.max}  answer mean ${x.assistant.mean} p95 ${x.assistant.p95} max ${x.assistant.max}  total ${x.total.sum.toLocaleString("en-US")}`;
  };
  const dropped = Object.entries(s.dropped).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(", ") || "none";
  return [
    `inputs ${s.inputs}; dropped: ${dropped}; on-screen texts normalised for the grammar: ${s.normalizedTexts}`,
    t("train"),
    t("val"),
    t("synthetic"),
    `by style: ${Object.entries(s.byStyle).map(([k, n]) => `${k} ${n}`).join(", ")}`,
    ...Object.entries(s.dropSamples).flatMap(([k, xs]) => xs.map((x) => `  dropped ${k}: ${x}`)),
  ].join("\n");
}

function main() {
  const argv = process.argv.slice(2);
  const flag = (k: string) => {
    const i = argv.indexOf(k);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const out = resolve(flag("--out") ?? join(ROOT, "runs/distill"));
  let ctx: { lib: Library; scope: PackScope };
  const indexPath = flag("--index");
  if (indexPath) {
    const cat = flag("--catalogs");
    if (!cat) throw new Error("--index needs --catalogs <render-spec>/src/catalog");
    ctx = libraryFromIndex(JSON.parse(readFileSync(indexPath, "utf8")) as PackIndex, readCatalogDir(cat));
  } else {
    // The production pack's index from the private library (scripts/prod-pack.ts).
    ctx = { lib: loadLibrary(), scope: scopeFromIndex(prodBundle().index) };
  }
  const inputs: DistillInput[] = [];
  const fx = flag("--fixtures");
  if (fx) inputs.push(...fixtureInputs(readFixtures(fx)));
  const plansPath = flag("--plans") ?? (fx ? undefined : join(ROOT, "runs/eval/subq-savant-1.4-plans.jsonl"));
  if (plansPath) {
    if (!existsSync(plansPath)) throw new Error(`${plansPath} not found (run the eval first, or pass --fixtures)`);
    const rows = readFileSync(plansPath, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as PlanRow);
    inputs.push(...planRowInputs(rows, flag("--tiers")?.split(",")));
  }
  if (!inputs.length) throw new Error("no inputs: pass --fixtures <dir> and/or --plans <jsonl>");
  const r = distill(inputs, ctx);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "train.jsonl"), toJsonl(r.train));
  writeFileSync(join(out, "val.jsonl"), toJsonl(r.val));
  writeFileSync(join(out, "synthetic.jsonl"), toJsonl(r.synthetic));
  writeFileSync(join(out, "stats.json"), JSON.stringify(r.stats, null, 1) + "\n");
  console.log(report(r));
  console.log(`-> ${out}/{train,val,synthetic}.jsonl, stats.json`);
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) main();
