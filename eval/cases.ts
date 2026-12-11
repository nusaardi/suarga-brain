// Eval cases: one recording each (English mock transcript, word timings generated from a fixed seed).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "../src/env.ts";
import { wordsFromText, type Word } from "../src/transcript.ts";

export interface EvalCase {
  id: string;
  style: string;
  title: string;
  seed: number;
  text: string;
  words: Word[];
}

export const CASES_DIR = join(ROOT, "eval/cases");

/** All cases in id order, or only the ids given (e.g. ["c01", "c03"]). */
export function loadCases(ids?: string[]): EvalCase[] {
  const all = readdirSync(CASES_DIR)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(CASES_DIR, f), "utf8")) as Omit<EvalCase, "words">)
    .map((c) => ({ ...c, words: wordsFromText(c.text, c.seed) }));
  if (!ids?.length) return all;
  const missing = ids.filter((id) => !all.some((c) => c.id === id));
  if (missing.length) throw new Error(`unknown case ids: ${missing.join(", ")}`);
  return all.filter((c) => ids.includes(c.id));
}
