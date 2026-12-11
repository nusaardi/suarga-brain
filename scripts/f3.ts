// F3 proof: (1) one transcript per style planned by the model on pack S, each plan through the checker
// (attempt 2 gets the checker's errors; after that the automatic plan); (2) a writer that returns a
// deliberately broken plan must be rejected twice and fall back to the automatic plan, which must pass.
//   node scripts/f3.ts [--model <id>] [--cases c01,c02] [--skip-model]
import { loadEnv } from "../src/env.ts";
import { loadLibrary } from "../src/library.ts";
import { writeRun } from "../src/log.ts";
import { modelWriter, planEdit, type PlanWriter } from "../src/plan.ts";
import { packText } from "../src/prompt.ts";
import { resolveModel } from "../src/providers.ts";
import { translate } from "../src/translate.ts";
import type { EditPlan } from "../src/contracts/t1-plan.ts";
import { loadCases } from "../eval/cases.ts";
import { memoryCompliance, renderMemory } from "../eval/workspace.ts";

loadEnv();
const arg = (k: string) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const lib = loadLibrary();
const library = packText("S");
const memory = renderMemory();
const ids = arg("--cases")?.split(",") ?? ["c01", "c02", "c03", "c04", "c05", "c06"];
const cases = loadCases(ids);

// (2) Broken plan: invented object, invented technique, a reference that is not in pack S, unspoken text.
const broken = (style: string): EditPlan => ({
  style,
  format_id: "viral-format-9000",
  hook_formula: "Z9",
  picks: [
    { word_i: 0, end_i: 3, kind: "object", id: "mega-title-3d", text: "Secret billionaire trick", ref: "c99-99", why: "invented" },
    { word_i: 5, end_i: 8, kind: "technique", id: "hyper-glitch-zoom", text: "", ref: "", why: "invented" },
  ],
  memory_used: [],
});
const calls: number[] = [];
const brokenWriter = (style: string): PlanWriter => async (_m, attempt) => {
  calls.push(attempt);
  return { plan: broken(style) };
};
let brokenOk = true;
for (const c of cases) {
  calls.length = 0;
  const r = await planEdit({ job: { id: c.id, style: c.style, words: c.words }, library, memory, lib, writer: brokenWriter(c.style) });
  const rejected = r.attempts.every((a) => a.check && !a.check.ok);
  const ok = r.source === "fallback" && calls.length === 2 && rejected && r.check.ok;
  brokenOk &&= ok;
  console.log(
    `broken  ${c.id} ${c.style.padEnd(16)} attempts ${calls.length} rejected ${rejected} -> ${r.source}, fallback passes: ${r.check.ok} (${r.plan.picks.length} picks)` +
      `  first errors: ${r.attempts[0]?.check?.errors.slice(0, 3).join(" | ")}`,
  );
}
console.log(`broken-plan proof: ${brokenOk ? "PASS" : "FAIL"}\n`);

if (process.argv.includes("--skip-model")) process.exit(brokenOk ? 0 : 1);

// (1) The model on pack S, one case per style, sequential.
const model = resolveModel(arg("--model"));
const rows: unknown[] = [];
let allPass = true;
for (const c of cases) {
  const r = await planEdit({
    job: { id: c.id, style: c.style, words: c.words },
    library,
    memory,
    lib,
    writer: modelWriter(model, { task: "t1-plan", tag: `f3:${c.id}`, pack: "S" }),
  });
  const engine = translate(r.plan, c.words, lib);
  const prefs = memoryCompliance(r.plan, c.words).filter((p) => p.applies);
  const secs = r.attempts.reduce((n, a) => n + (a.record?.totalMs ?? 0), 0) / 1000;
  const list = r.attempts.reduce((n, a) => n + (a.record?.listUsd ?? 0), 0);
  const billed = r.attempts.reduce((n, a) => n + (a.record?.billedUsd ?? 0), 0);
  allPass &&= r.source === "model";
  const st = r.check.stats;
  console.log(
    `model   ${c.id} ${c.style.padEnd(16)} ${r.source.padEnd(8)} attempts ${r.attempts.length} pass@1 ${!!r.attempts[0]?.check?.ok} ` +
      `picks ${st.picks} objects ${st.distinctObjects} techniques ${st.distinctTechniques} engine items ${engine.items.length} pending ${engine.pending.length} ` +
      `memory ${prefs.filter((p) => p.ok).length}/${prefs.length}  ${secs.toFixed(1)} s  list $${list.toFixed(4)} billed $${billed.toFixed(4)}`,
  );
  for (const a of r.attempts) if (!a.check?.ok) console.log(`        attempt ${a.n} rejected: ${(a.check?.errors ?? [a.error]).slice(0, 4).join(" | ")}`);
  rows.push({ case: c.id, style: c.style, source: r.source, plan: r.plan, check: r.check, prefs, engine, attempts: r.attempts.map((a) => ({ n: a.n, ok: a.check?.ok ?? false, errors: a.check?.errors ?? [a.error], warnings: a.check?.warnings, record: a.record })) });
}
const file = writeRun(`f3-${model.model.id}`, { at: new Date().toISOString(), model: model.model.id, brokenOk, allPass, rows });
console.log(`\nmodel plans passing the checker: ${allPass ? "all" : "NOT all"} — written to ${file}`);
process.exit(brokenOk && allPass ? 0 : 1);
