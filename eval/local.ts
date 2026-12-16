// Eval of a small local model in compact mode, compared with Savant at 200k on the same cases.
//   LOCAL_BASE_URL=http://127.0.0.1:8080/v1 [LOCAL_MODEL=qwen3-4b-suarga] node eval/local.ts [--cases c01,c02] [--attempts 2] [--no-grammar] [--allow-remote]
// The local model reads one style's compact catalog plus the client rules (src/compact-prompt.ts), writes
// t1-compact under the style's GBNF grammar, and its plan goes through the same checker. Rows append to
// runs/eval/local-<model>.jsonl; the comparison is written to runs/eval/local-<model>.md (eval/RESULTS.md
// is not touched). Savant rows come from runs/eval/subq-savant-1.4.jsonl, latest 200k row per case.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compactLibrary } from "../src/compact-prompt.ts";
import { ROOT, loadEnv } from "../src/env.ts";
import { compactGrammar } from "../src/grammar.ts";
import { loadLibrary, type Library } from "../src/library.ts";
import { writeRun } from "../src/log.ts";
import { compactPrompt, compactWriter, planEdit, T1_MODES, type PlanWriter } from "../src/plan.ts";
import { localModel, type ResolvedModel } from "../src/providers.ts";
import type { ClientRule } from "../src/rules/extract.ts";
import { packScope } from "../src/scope.ts";
import { loadCases, type EvalCase } from "./cases.ts";
import { memoryCompliance, workspaceRules, type PrefResult } from "./workspace.ts";

export interface LocalRow {
  at: string;
  model: string;
  case: string;
  style: string;
  passFirst: boolean;
  source: "model" | "fallback";
  attempts: number;
  errors: string[];
  picks: number;
  prefs: PrefResult[];
  promptTokens: number;
  completionTokens: number;
  totalS: number;
  callError?: string;
}

/** The part of a Savant eval row the report compares (eval/run.ts EvalRow). */
export interface SavantRow {
  case: string;
  tier: string;
  passFirst: boolean;
  prefs: PrefResult[];
  totalS: number;
}

export async function runLocalEval(o: {
  model: ResolvedModel;
  cases: EvalCase[];
  lib: Library;
  library: string;
  rules: ClientRule[];
  attempts?: number;
  grammar?: boolean;
  log?: boolean;
  /** Replace the model writer (tests). */
  writer?: (c: EvalCase, grammar: string) => PlanWriter;
}): Promise<LocalRow[]> {
  const scope = packScope(o.library);
  const rows: LocalRow[] = [];
  for (const c of o.cases) {
    const job = { id: c.id, style: c.style, words: c.words };
    const grammar = compactGrammar(compactPrompt({ job, library: o.library, lib: o.lib, scope }).ids);
    const writer = o.writer?.(c, grammar) ?? compactWriter(o.model, { grammar: o.grammar === false ? undefined : grammar, tag: `local:${c.id}`, pack: "compact", log: o.log });
    const r = await planEdit({ job, library: o.library, rules: o.rules, lib: o.lib, writer, attempts: o.attempts ?? 2, mode: T1_MODES.compact });
    const first = r.attempts[0];
    rows.push({
      at: new Date().toISOString(),
      model: o.model.model.id,
      case: c.id,
      style: c.style,
      passFirst: !!first?.check?.ok,
      source: r.source,
      attempts: r.attempts.length,
      errors: first?.check?.errors ?? (first?.error ? [first.error] : []),
      picks: first?.plan?.picks.length ?? 0,
      prefs: first?.plan ? memoryCompliance(first.plan, c.words) : [],
      promptTokens: first?.record?.promptTokens ?? 0,
      completionTokens: r.attempts.reduce((n, a) => n + (a.record?.completionTokens ?? 0), 0),
      totalS: r.attempts.reduce((n, a) => n + (a.record?.totalMs ?? 0), 0) / 1000,
      ...(first?.error ? { callError: first.error } : {}),
    });
  }
  return rows;
}

const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : "n/a");

/** Markdown comparing the local rows with Savant's latest 200k row for the same cases. */
export function localReport(local: LocalRow[], savant: SavantRow[], model: string): string {
  const latest = new Map<string, SavantRow>();
  for (const r of savant) if (r.tier === "200k") latest.set(r.case, r);
  const ids = [...new Set(local.map((r) => r.case))].sort();
  const sav = ids.map((id) => latest.get(id)).filter((r): r is SavantRow => !!r);
  const loc = ids.map((id) => local.findLast((r) => r.case === id)!);
  const summary = (rs: { passFirst: boolean; prefs: PrefResult[]; totalS: number }[]) => {
    const ap = rs.flatMap((r) => r.prefs.filter((p) => p.applies));
    const times = rs.map((r) => r.totalS).sort((a, b) => a - b);
    const median = times.length ? (times[(times.length - 1) >> 1]! + times[times.length >> 1]!) / 2 : 0;
    return { n: rs.length, pass: pct(rs.filter((r) => r.passFirst).length, rs.length), rules: `${ap.filter((p) => p.ok).length}/${ap.length}`, median: `${median.toFixed(0)} s` };
  };
  const a = summary(loc);
  const b = summary(sav);
  const lines = [
    `# Local model vs Savant 200k: ${model}`,
    "",
    `Same cases, first attempt. *Client rules* = the four planted workspace preferences followed / those that apply (the local model gets them as explicit rules; Savant 200k reads the 30-video memory).`,
    "",
    "| Model | Cases | pass@1 | Client rules | Time (median) |",
    "|---|---|---|---|---|",
    `| ${model} (compact) | ${a.n} | ${a.pass} | ${a.rules} | ${a.median} |`,
    `| subq-savant-1.4 (200k) | ${b.n} | ${b.pass} | ${b.rules} | ${b.median} |`,
    "",
    "| Case | Style | Local pass@1 | Local rules | Savant pass@1 | Savant rules | Local first errors |",
    "|---|---|---|---|---|---|---|",
  ];
  for (const r of loc) {
    const s = latest.get(r.case);
    const ok = (ps: PrefResult[]) => {
      const ap = ps.filter((p) => p.applies);
      return `${ap.filter((p) => p.ok).length}/${ap.length}`;
    };
    lines.push(`| ${r.case} | ${r.style} | ${r.passFirst ? "yes" : "no"} | ${ok(r.prefs)} | ${s ? (s.passFirst ? "yes" : "no") : "-"} | ${s ? ok(s.prefs) : "-"} | ${r.errors.slice(0, 2).join("; ").replace(/\|/g, "/") || "-"} |`);
  }
  return lines.join("\n") + "\n";
}

async function main() {
  loadEnv();
  const argv = process.argv.slice(2);
  const flag = (k: string) => {
    const i = argv.indexOf(k);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const model = localModel(process.env, undefined, { allowRemote: argv.includes("--allow-remote") });
  const lib = loadLibrary();
  const rows = await runLocalEval({
    model,
    cases: loadCases(flag("--cases")?.split(",")),
    lib,
    library: compactLibrary(),
    rules: workspaceRules(lib.techniques.map((t) => t.id)).rules,
    attempts: Number(flag("--attempts") ?? 2),
    grammar: !argv.includes("--no-grammar"),
  });
  const id = `local-${model.model.id.replace(/[^\w.-]+/g, "_")}`;
  for (const r of rows) {
    writeRun(`eval/${id}`, r);
    console.log(`${r.case} pass@1 ${r.passFirst ? "yes" : "no "} picks ${r.picks} ${r.totalS.toFixed(0)} s${r.passFirst ? "" : `  ${r.errors.slice(0, 2).join(" | ")}`}`);
  }
  const savantFile = join(ROOT, "runs/eval/subq-savant-1.4.jsonl");
  const savant = existsSync(savantFile) ? readFileSync(savantFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as SavantRow) : [];
  const out = join(ROOT, "runs/eval", `${id}.md`);
  writeFileSync(out, localReport(rows, savant, model.model.id));
  console.log(`wrote ${out}`);
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("eval/local.ts")) await main();
