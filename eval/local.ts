// Local eval harness: the 20 eval recordings planned by a local model in compact mode (src/local.ts), scored
// by the same T1 checker and the same client rules (the Lumen workspace's, extracted from its comments).
//
//   LOCAL_BASE_URL=http://127.0.0.1:8080/v1 node eval/local.ts [--cases c01,c02] [--attempts 1] [--mode compact]
//       [--index <pack-index.json> --catalogs <render-spec>/src/catalog] [--allow-remote] [--out <jsonl>]
//
// Ids come from the production pack index (default: packs/out/library.json + scripts/prod-pack.ts), or from a
// pack-index.json + catalogs without the private library. Rows go to runs/eval/local-<model>.jsonl.
// The endpoint must be local (localhost or a private network) unless --allow-remote is given.
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { ROOT, loadEnv } from "../src/env.ts";
import { loadLibrary, type Library } from "../src/library.ts";
import { localConfig, runLocal, type LocalMode, type LocalRun } from "../src/local.ts";
import { libraryFromIndex, readCatalogDir, scopeFromIndex, type PackIndex } from "../src/pack-index.ts";
import { extractRules } from "../src/rules/extract.ts";
import type { PackScope } from "../src/scope.ts";
import { prodBundle } from "../scripts/prod-pack.ts";
import { loadCases } from "./cases.ts";
import { clientComments } from "./workspace.ts";

export interface LocalRow {
  at: string;
  model: string;
  case: string;
  style: string;
  mode: string;
  passFirst: boolean;
  ok: boolean;
  attempts: number;
  promptTokens: number;
  completionTokens: number;
  totalS: number;
  parseErrors: string[];
  errors: string[];
  picks: number;
  rules: { kind: string; word?: string; n?: number; applies: boolean; ok: boolean; detail: string }[];
  answer: string;
}

export function toRow(model: string, c: { id: string; style: string }, mode: string, r: LocalRun): LocalRow {
  const first = r.attempts[0]!;
  const last = r.attempts.at(-1)!;
  return {
    at: new Date().toISOString(),
    model,
    case: c.id,
    style: c.style,
    mode,
    passFirst: r.passFirst,
    ok: r.ok,
    attempts: r.attempts.length,
    promptTokens: r.attempts.reduce((s, a) => s + a.reply.promptTokens, 0),
    completionTokens: r.attempts.reduce((s, a) => s + a.reply.completionTokens, 0),
    totalS: r.attempts.reduce((s, a) => s + a.reply.ms, 0) / 1000,
    parseErrors: first.parseErrors,
    errors: first.errors.slice(0, 10),
    picks: last.plan?.picks.length ?? 0,
    rules: first.rules.map((x) => ({ kind: x.rule.kind, ...(x.rule.word ? { word: x.rule.word } : {}), ...(x.rule.n !== undefined ? { n: x.rule.n } : {}), applies: x.applies, ok: x.ok, detail: x.detail })),
    answer: first.reply.text,
  };
}

export function summary(rows: readonly LocalRow[]): string {
  if (!rows.length) return "no rows";
  const times = rows.map((r) => r.totalS).sort((a, b) => a - b);
  const median = (times[(times.length - 1) >> 1]! + times[times.length >> 1]!) / 2;
  const rules = rows.flatMap((r) => r.rules.filter((x) => x.applies));
  const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : "n/a");
  return [
    `cases ${rows.length}: pass@1 ${pct(rows.filter((r) => r.passFirst).length, rows.length)}, passed after retries ${pct(rows.filter((r) => r.ok).length, rows.length)}, ` +
      `answers that did not parse ${rows.filter((r) => r.parseErrors.length).length}, client rules followed ${rules.filter((x) => x.ok).length}/${rules.length}, ` +
      `median ${median.toFixed(1)} s, tokens in/out ${rows.reduce((s, r) => s + r.promptTokens, 0)}/${rows.reduce((s, r) => s + r.completionTokens, 0)}`,
    ...rows.filter((r) => !r.passFirst).map((r) => `  ${r.case} ${r.style}: ${r.errors.slice(0, 2).join(" | ")}`),
  ].join("\n");
}

async function main() {
  loadEnv();
  const argv = process.argv.slice(2);
  const flag = (k: string) => {
    const i = argv.indexOf(k);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const cfg = localConfig(process.env, { allowRemote: argv.includes("--allow-remote") });
  let ctx: { lib: Library; scope: PackScope };
  const indexPath = flag("--index");
  if (indexPath) {
    const cat = flag("--catalogs");
    if (!cat) throw new Error("--index needs --catalogs <render-spec>/src/catalog");
    ctx = libraryFromIndex(JSON.parse(readFileSync(indexPath, "utf8")) as PackIndex, readCatalogDir(cat));
  } else ctx = { lib: loadLibrary(), scope: scopeFromIndex(prodBundle().index) };
  const mode = (flag("--mode") ?? "compact") as LocalMode;
  const attempts = Math.max(1, Number(flag("--attempts") ?? 1));
  const rules = extractRules(clientComments());
  const cases = loadCases(flag("--cases")?.split(",")).filter((c) => ctx.scope.styles.has(c.style));
  const out = resolve(flag("--out") ?? join(ROOT, "runs/eval", `local-${cfg.model.replace(/[^\w.-]+/g, "_")}.jsonl`));
  mkdirSync(dirname(out), { recursive: true });
  console.log(`local eval: ${cases.length} cases on ${cfg.model} at ${cfg.baseUrl}, mode ${mode}, ${rules.length} client rules`);
  const rows: LocalRow[] = [];
  for (const c of cases) {
    const r = await runLocal(cfg, { id: c.id, style: c.style, words: c.words, rules }, ctx, { mode, attempts });
    const row = toRow(cfg.model, c, mode, r);
    rows.push(row);
    appendFileSync(out, JSON.stringify(row) + "\n");
    const ap = row.rules.filter((x) => x.applies);
    console.log(`${c.id.slice(0, 3)} ${c.style.padEnd(16)} ${row.totalS.toFixed(1).padStart(6)} s  pass@1 ${row.passFirst ? "yes" : "no "}  picks ${row.picks}  rules ${ap.filter((x) => x.ok).length}/${ap.length}${row.passFirst ? "" : `  ${row.errors.slice(0, 2).join(" | ")}`}`);
  }
  console.log(summary(rows));
  console.log(`rows -> ${out}`);
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) await main();
