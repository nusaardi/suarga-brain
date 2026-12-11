// One JSON line per model call in runs/calls.jsonl: model, tokens (prompt, cached, completion, reasoning),
// timings and cost. runs/ is git-ignored.
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { ROOT } from "./env.ts";

export interface CallRecord {
  at: string;
  task: string;
  tag?: string;
  provider: string;
  model: string;
  pack?: string;
  promptChars: number;
  promptTokens: number;
  cachedTokens: number;
  completionTokens: number;
  reasoningTokens: number;
  /** ms until response headers, first stream chunk, first answer (non-reasoning) token, and done. */
  headersMs: number;
  firstChunkMs: number;
  firstContentMs: number;
  totalMs: number;
  finishReason: string;
  listUsd: number;
  billedUsd: number;
  transportTries: number;
  schemaOk: boolean;
  error?: string;
}

export const RUNS_DIR = join(ROOT, "runs");

export function logCall(rec: CallRecord, file = "calls.jsonl"): void {
  mkdirSync(RUNS_DIR, { recursive: true });
  appendFileSync(join(RUNS_DIR, file), JSON.stringify(rec) + "\n");
}

export function writeRun(name: string, data: unknown): string {
  const path = join(RUNS_DIR, name.endsWith(".jsonl") ? name : `${name}.jsonl`);
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, JSON.stringify(data) + "\n");
  return path;
}
