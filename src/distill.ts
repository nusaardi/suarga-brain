// Distillation data for a small local planner: every plan the big model got right becomes one chat example
// in compact mode (src/compact-job.ts). An example is kept only if the answer would pass at test time:
// ids inside this style's grammar, the T1 checker, the client's rules, and a byte-exact compact round trip.
//
// Output (JSONL, one example per line: {"messages": [...], "meta": {...}}):
//   train.jsonl, val.jsonl   examples written by the model; val = sha256(user message) mod 10 == 0, so every
//                            example of one job lands in the same split
//   synthetic.jsonl          examples whose answer is the deterministic fallback plan, marked
//                            `"synthetic": true`, kept apart so they can be mixed in (or not) on purpose
//   stats.json               counts, dropped reasons, normalised texts, token estimates per split (prompt =
//                            system + user, assistant = the answer; characters / calibrated chars-per-token)
// Duplicates (same user and assistant bytes) are written once.
import { createHash } from "node:crypto";
import { checkPlan } from "./check.ts";
import { compactMessages, compactTarget, styleCatalog, type StyleCatalog } from "./compact-job.ts";
import { parseCompact, serializeCompact } from "./contracts/t1-compact.ts";
import type { EditPlan } from "./contracts/t1-plan.ts";
import { outsideGrammar, styleIds } from "./grammar.ts";
import type { Library } from "./library.ts";
import type { Message } from "./model.ts";
import { checkRules, ruleErrors } from "./rules/check.ts";
import type { ClientRule } from "./rules/types.ts";
import type { PackScope } from "./scope.ts";
import { estimateTokens } from "./tokens.ts";
import type { Word } from "./transcript.ts";

export interface DistillInput {
  /** Case or fixture id. */
  id: string;
  style: string;
  words: Word[];
  plan: EditPlan;
  /** Who wrote the plan: a model (kept as real data) or the fallback planner (synthetic). */
  source: "model" | "fallback";
  /** Where the example came from (e.g. "savant-200k", "eval:200k"), for the stats. */
  origin: string;
  rules: ClientRule[];
}

export interface DistillExample {
  messages: Message[];
  synthetic?: true;
  meta: {
    id: string;
    style: string;
    origin: string;
    split: "train" | "val";
    hash: string;
    picks: number;
    rules: number;
    normalizedTexts: number;
    /** Estimated tokens: system + user message, and the answer. */
    tokens: { prompt: number; assistant: number };
  };
}

export type DropReason = "grammar" | "checker" | "rule" | "roundtrip" | "duplicate" | "no_picks" | "style";

export interface TokenStats {
  n: number;
  mean: number;
  p50: number;
  p95: number;
  max: number;
  sum: number;
}

export interface DistillStats {
  inputs: number;
  written: { train: number; val: number; synthetic: number };
  dropped: Record<DropReason, number>;
  /** First few drops per reason, "id: why". */
  dropSamples: Record<string, string[]>;
  normalizedTexts: number;
  byStyle: Record<string, number>;
  tokens: Record<"train" | "val" | "synthetic", { prompt: TokenStats; assistant: TokenStats; total: TokenStats }>;
}

export interface DistillResult {
  train: DistillExample[];
  val: DistillExample[];
  synthetic: DistillExample[];
  stats: DistillStats;
}

const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
/** val when the user message's hash is 0 mod 10 (first 8 hex digits), else train. */
export const splitOf = (userHash: string): "train" | "val" => (parseInt(userHash.slice(0, 8), 16) % 10 === 0 ? "val" : "train");

export function tokenStats(xs: number[]): TokenStats {
  if (!xs.length) return { n: 0, mean: 0, p50: 0, p95: 0, max: 0, sum: 0 };
  const s = [...xs].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]!;
  const sum = s.reduce((a, b) => a + b, 0);
  return { n: s.length, mean: Math.round(sum / s.length), p50: at(0.5), p95: at(0.95), max: s.at(-1)!, sum };
}

export function distill(inputs: readonly DistillInput[], ctx: { lib: Library; scope: PackScope }): DistillResult {
  const out: DistillResult = {
    train: [],
    val: [],
    synthetic: [],
    stats: {
      inputs: inputs.length,
      written: { train: 0, val: 0, synthetic: 0 },
      dropped: { grammar: 0, checker: 0, rule: 0, roundtrip: 0, duplicate: 0, no_picks: 0, style: 0 },
      dropSamples: {},
      normalizedTexts: 0,
      byStyle: {},
      tokens: {} as DistillStats["tokens"],
    },
  };
  const seen = new Set<string>();
  const catalogs = new Map<string, StyleCatalog>();
  const drop = (x: DistillInput, why: DropReason, detail: string) => {
    out.stats.dropped[why]++;
    const list = (out.stats.dropSamples[why] ??= []);
    if (list.length < 5) list.push(`${x.id}: ${detail.slice(0, 200)}`);
  };

  for (const x of inputs) {
    if (!ctx.lib.styles[x.style] || !ctx.scope.styles.has(x.style)) {
      drop(x, "style", `style ${x.style} is not in the index`);
      continue;
    }
    const { plan, normalized } = compactTarget({ ...x.plan, style: x.style });
    if (!plan.picks.length) {
      drop(x, "no_picks", "plan has no picks");
      continue;
    }
    const outside = outsideGrammar(plan.picks, styleIds(ctx.lib, x.style, ctx.scope, { refs: false }));
    const fmtOk = ctx.scope.formats.has(plan.format_id) && (!plan.hook_formula || ctx.scope.hookFormulas.has(plan.hook_formula));
    if (outside.length || !fmtOk || plan.picks.length > 80) {
      drop(x, "grammar", outside.length ? outside.join(", ") : !fmtOk ? `format ${plan.format_id} / hook ${plan.hook_formula}` : `${plan.picks.length} picks`);
      continue;
    }
    const check = checkPlan(plan, { lib: ctx.lib, scope: ctx.scope, words: x.words, style: x.style });
    if (!check.ok) {
      drop(x, "checker", check.errors.slice(0, 2).join("; "));
      continue;
    }
    const broken = ruleErrors(checkRules(plan, x.words, x.rules));
    if (broken.length) {
      drop(x, "rule", broken[0]!);
      continue;
    }
    const assistant = serializeCompact(plan);
    const back = parseCompact(assistant);
    if (back.errors.length || JSON.stringify(back.plan) !== JSON.stringify(plan)) {
      drop(x, "roundtrip", back.errors[0] ?? "plan changed in the round trip");
      continue;
    }
    let catalog = catalogs.get(x.style);
    if (!catalog) catalogs.set(x.style, (catalog = styleCatalog(ctx.lib, x.style, ctx.scope)));
    const [system, user] = compactMessages({ job: { style: x.style, words: x.words }, rules: x.rules, catalog });
    const hash = sha(`${user!.content}\n\u0000\n${assistant}`);
    if (seen.has(hash)) {
      drop(x, "duplicate", hash.slice(0, 12));
      continue;
    }
    seen.add(hash);
    const split = splitOf(sha(user!.content));
    const ex: DistillExample = {
      messages: [system!, user!, { role: "assistant", content: assistant }],
      ...(x.source === "fallback" ? { synthetic: true as const } : {}),
      meta: {
        id: x.id,
        style: x.style,
        origin: x.origin,
        split,
        hash,
        picks: plan.picks.length,
        rules: x.rules.length,
        normalizedTexts: normalized,
        tokens: { prompt: estimateTokens(system!.content + user!.content), assistant: estimateTokens(assistant) },
      },
    };
    out.stats.normalizedTexts += normalized;
    out.stats.byStyle[x.style] = (out.stats.byStyle[x.style] ?? 0) + 1;
    if (x.source === "fallback") out.synthetic.push(ex);
    else out[split].push(ex);
  }
  for (const k of ["train", "val", "synthetic"] as const) {
    out.stats.written[k] = out[k].length;
    const p = out[k].map((e) => e.meta.tokens.prompt);
    const a = out[k].map((e) => e.meta.tokens.assistant);
    out.stats.tokens[k] = { prompt: tokenStats(p), assistant: tokenStats(a), total: tokenStats(p.map((v, i) => v + a[i]!)) };
  }
  return out;
}

export const toJsonl = (xs: readonly DistillExample[]) => xs.map((x) => JSON.stringify(x)).join("\n") + (xs.length ? "\n" : "");
