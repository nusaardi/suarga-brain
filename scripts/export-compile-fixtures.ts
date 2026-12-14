// Writes the fixtures the suarga render-spec compiler is tested on (no model calls):
// - the 20 eval cases with the Savant plan kept for the 200k tier (runs/eval/subq-savant-1.4-plans.jsonl),
// - the 18 golden G3 transcripts (3 scripts x 6 styles, read from render-spec) with the deterministic fallback plan,
// - the technique -> engine object map from packs/out/library.json.
//
//   node scripts/export-compile-fixtures.ts <suarga>/packages/render-spec/test/fixtures/compile
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { ROOT } from "../src/env.ts";
import type { EditPlan } from "../src/contracts/t1-plan.ts";
import { fallbackPlan } from "../src/fallback.ts";
import { loadLibrary } from "../src/library.ts";
import { packScope } from "../src/scope.ts";
import type { Word } from "../src/transcript.ts";
import { loadCases } from "../eval/cases.ts";
import { tierInput } from "../eval/tiers.ts";

const out = process.argv[2];
if (!out) throw new Error("usage: node scripts/export-compile-fixtures.ts <render-spec>/test/fixtures/compile");
const OUT = resolve(out);
const GOLDEN = join(OUT, "..", "golden");
if (!existsSync(GOLDEN)) throw new Error(`golden fixtures not found next to ${OUT}`);
mkdirSync(OUT, { recursive: true });

const FPS = 24;
/** Frames after the last word (the same short breath the prepared edits keep). */
const PAD = 6;
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const words = (ws: Word[]) => ws.map((w) => ({ word: w.word, start: r3(w.start), end: r3(w.end) }));

interface Fixture {
  id: string;
  style: string;
  source: "savant-200k" | "fallback";
  words: { word: string; start: number; end: number }[];
  frames: number;
  /** Prepared scenes, when the engine wrote them (golden); null = the compiler makes them. */
  scenes: unknown[] | null;
  /** Jump cuts in edit frames. */
  jumps: number[];
  plan: EditPlan;
}

const write = (f: Fixture) => writeFileSync(join(OUT, `${f.id}.json`), JSON.stringify(f, null, 1) + "\n");
const lib = loadLibrary();
const written: string[] = [];

// 1. Eval cases: the first 200k row per case (final plan when the checker repaired it).
const rows = readFileSync(join(ROOT, "runs/eval/subq-savant-1.4-plans.jsonl"), "utf8")
  .split("\n")
  .filter(Boolean)
  .map((l) => JSON.parse(l) as { case: string; tier: string; plan?: EditPlan; final?: EditPlan; source?: string });
const cases = loadCases();
for (const c of cases) {
  const row = rows.find((r) => r.tier === "200k" && r.case === c.id.slice(0, 3));
  const plan = row?.final ?? row?.plan;
  if (!plan) throw new Error(`no 200k plan for ${c.id}`);
  const ws = words(c.words);
  const last = ws.at(-1)?.end ?? 0;
  write({ id: `${c.id.slice(0, 3)}-${c.style}`, style: c.style, source: "savant-200k", words: ws, frames: Math.ceil(last * FPS) + PAD, scenes: null, jumps: [], plan });
  written.push(c.id);
}

// 2. Golden G3 transcripts with the fallback plan (the plan production uses when the model fails twice).
const anyCase = cases[0];
if (!anyCase) throw new Error("no eval cases");
const scope = packScope(tierInput("200k", anyCase, lib).library);
for (const f of readdirSync(GOLDEN).filter((x) => x.endsWith(".json")).sort()) {
  const g = JSON.parse(readFileSync(join(GOLDEN, f), "utf8")) as {
    style: string;
    scripts: { key: string; frames: number; scenes: unknown[]; words: Word[]; spec: Record<string, unknown> }[];
  };
  for (const s of g.scripts) {
    // Podcast golden edits zoom once per jump cut: the zoom starts are the cuts.
    const zoom = g.style === "podcast-minimal" && Array.isArray(s.spec.zoom) ? (s.spec.zoom as number[][]) : [];
    const jumps = zoom.map((z) => Math.round((z[0] ?? 0) * FPS)).filter((j) => j > 0);
    const plan = fallbackPlan(lib, scope, g.style, s.words);
    write({ id: `g-${g.style}-${s.key}`, style: g.style, source: "fallback", words: words(s.words), frames: s.frames, scenes: s.scenes, jumps, plan });
    written.push(`${g.style}/${s.key}`);
  }
}

// 3. Technique -> engine objects per style.
const techniques = Object.fromEntries(
  lib.techniques
    .filter((t) => Object.keys(t.engine ?? {}).length)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((t) => [t.id, { engine: t.engine }]),
);
writeFileSync(join(OUT, "techniques.json"), JSON.stringify(techniques, null, 1) + "\n");
console.log(`${written.length} fixtures + techniques.json (${Object.keys(techniques).length} techniques) -> ${OUT}`);
