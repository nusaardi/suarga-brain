// T1 speed: plan the same cases on pack S with each T1 mode (src/plan.ts T1_MODES) and record wall time,
// reasoning tokens, cache hits and whether the plan passes the checker. One attempt per case, so the
// number of calls is exact: cases x parts per mode. Cases of one mode run in parallel; modes run in turn.
//   node scripts/t1-modes.ts [--model <id>] [--cases c03,c05] [--modes direct,lean,split]
// Writes runs/t1-modes-<model>.jsonl and eval/T1-MODES.md (included in eval/RESULTS.md by eval/run.ts).
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, loadEnv } from "../src/env.ts";
import { loadLibrary } from "../src/library.ts";
import { writeRun, RUNS_DIR } from "../src/log.ts";
import { T1_MODES, modelWriter, planEdit, splitParts } from "../src/plan.ts";
import { packText } from "../src/prompt.ts";
import { resolveModel } from "../src/providers.ts";
import { loadCases } from "../eval/cases.ts";
import { memoryCompliance, renderMemory } from "../eval/workspace.ts";

loadEnv();
const arg = (k: string) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const MAX_CALLS = 10;
const lib = loadLibrary();
const library = packText("S");
const memory = renderMemory();
const cases = loadCases(arg("--cases")?.split(",") ?? ["c03", "c05"]);
const modes = (arg("--modes")?.split(",") ?? ["direct", "lean", "split"]).map((m) => {
  const mode = T1_MODES[m];
  if (!mode) throw new Error(`unknown mode ${m}; known: ${Object.keys(T1_MODES).join(", ")}`);
  return mode;
});
const calls = modes.reduce((n, m) => n + cases.reduce((k, c) => k + splitParts(c.words, m.parts).length, 0), 0);
if (calls > MAX_CALLS && !process.argv.includes("--full")) {
  console.error(`This makes ${calls} calls (more than ${MAX_CALLS}). Add --full once that is approved.`);
  process.exit(2);
}
const model = resolveModel(arg("--model"));
console.log(`${calls} calls on ${model.model.id}, pack S, cases ${cases.map((c) => c.id).join(",")}, modes ${modes.map((m) => m.name).join(",")}`);

interface Row {
  mode: string;
  case: string;
  parts: number;
  pass: boolean;
  seconds: number;
  firstContentS: number;
  reasoning: number;
  output: number;
  prompt: number;
  cached: number;
  finish: string;
  picks: number;
  memory: string;
  listUsd: number;
  errors: string[];
}
const rows: Row[] = [];
for (const mode of modes) {
  const out = await Promise.all(
    cases.map(async (c) => {
      const r = await planEdit({
        job: { id: c.id, style: c.style, words: c.words },
        library,
        memory,
        lib,
        attempts: 1,
        mode,
        writer: modelWriter(model, { task: "t1-plan", tag: `modes:${c.id}`, pack: "S", mode }),
      });
      const a = r.attempts[0]!;
      const rec = a.record;
      const prefs = memoryCompliance(r.plan, c.words).filter((p) => p.applies);
      const parts = a.records ?? (rec ? [rec] : []);
      const row: Row = {
        mode: mode.name,
        case: c.id,
        parts: parts.length,
        pass: r.source === "model",
        seconds: (rec?.totalMs ?? 0) / 1000,
        firstContentS: (rec?.firstContentMs ?? 0) / 1000,
        reasoning: rec?.reasoningTokens ?? 0,
        output: rec?.completionTokens ?? 0,
        prompt: rec?.promptTokens ?? 0,
        cached: rec?.cachedTokens ?? 0,
        finish: [...new Set(parts.map((p) => p.finishReason))].join("/"),
        picks: r.source === "model" ? r.plan.picks.length : 0,
        memory: r.source === "model" ? `${prefs.filter((p) => p.ok).length}/${prefs.length}` : "-",
        listUsd: rec?.listUsd ?? 0,
        errors: (a.check?.errors ?? [a.error ?? ""]).filter(Boolean).slice(0, 4),
      };
      const partInfo = parts.length > 1 ? `  parts ${parts.map((p) => `${(p.totalMs / 1000).toFixed(0)}s/${p.reasoningTokens}r/${p.cachedTokens}c`).join(" ")}` : "";
      console.log(
        `${mode.name.padEnd(7)} ${c.id} pass ${row.pass} ${row.seconds.toFixed(1)} s  reasoning ${row.reasoning} of ${row.output}  cached ${row.cached}/${row.prompt}  finish ${row.finish}  picks ${row.picks} memory ${row.memory}${partInfo}` +
          (row.pass ? "" : `\n        rejected: ${row.errors.join(" | ")}`),
      );
      return { row, plan: r.plan, records: parts };
    }),
  );
  for (const o of out) rows.push(o.row);
  writeRun(`t1-modes-${model.model.id}`, { at: new Date().toISOString(), model: model.model.id, mode: mode.name, results: out });
}

// Baseline: the F3 run (mode "full") for the same cases, read from runs/f3-<model>.jsonl when present.
function baseline(): Row[] {
  try {
    const lines = readFileSync(join(RUNS_DIR, `f3-${model.model.id}.jsonl`), "utf8").trim().split("\n");
    const last = JSON.parse(lines[lines.length - 1]!);
    return last.rows
      .filter((r: any) => cases.some((c) => c.id === r.case))
      .map((r: any): Row => {
        const rec = r.attempts[0]?.record ?? {};
        return {
          mode: "full",
          case: r.case,
          parts: 1,
          pass: !!r.attempts[0]?.ok,
          seconds: (rec.totalMs ?? 0) / 1000,
          firstContentS: (rec.firstContentMs ?? 0) / 1000,
          reasoning: rec.reasoningTokens ?? 0,
          output: rec.completionTokens ?? 0,
          prompt: rec.promptTokens ?? 0,
          cached: rec.cachedTokens ?? 0,
          finish: rec.finishReason ?? "",
          picks: r.plan?.picks?.length ?? 0,
          memory: `${r.prefs.filter((p: any) => p.ok).length}/${r.prefs.length}`,
          listUsd: rec.listUsd ?? 0,
          errors: [],
        };
      });
  } catch {
    return [];
  }
}

const all = [...baseline(), ...rows];
const md = [
  "## T1 speed by mode",
  "",
  `Model \`${model.model.id}\`, pack S (about 75.6k prompt tokens), one attempt per case. "full" is the F3 run. Time is wall clock; for split it is the slowest part, and tokens are summed over the parts.`,
  "",
  "| Mode | Case | Calls | Passes checker | Time | Answer starts | Reasoning tokens | Output tokens | Cached prompt tokens | Picks | Memory rules |",
  "|---|---|---:|---|---:|---:|---:|---:|---:|---:|---:|",
  ...all.map(
    (r) =>
      `| ${r.mode} | ${r.case} | ${r.parts} | ${r.pass ? "yes" : `no (${r.finish === "length" ? "cut off" : "rejected"})`} | ${r.seconds.toFixed(1)} s | ${r.firstContentS ? `${r.firstContentS.toFixed(1)} s` : "-"} | ${r.reasoning.toLocaleString("en-US")} | ${r.output.toLocaleString("en-US")} | ${r.cached.toLocaleString("en-US")} of ${r.prompt.toLocaleString("en-US")} | ${r.picks} | ${r.memory} |`,
  ),
  "",
  "Modes: full = original instructions with a reason per pick; direct = plus \"decide directly, do not compare alternatives\"; lean = direct without the per-pick reason and with `max_tokens` 6000; split = lean, transcript split into 3 parts at sentence ends, planned in parallel and merged.",
  "",
].join("\n");
// Hand-written findings below the table survive a rerun.
const mdPath = join(ROOT, "eval/T1-MODES.md");
let findings = "";
try {
  const old = readFileSync(mdPath, "utf8");
  const at = old.indexOf("\nFindings:");
  if (at >= 0) findings = old.slice(at);
} catch {}
writeFileSync(mdPath, md + findings);
console.log(`\nwrote eval/T1-MODES.md`);
