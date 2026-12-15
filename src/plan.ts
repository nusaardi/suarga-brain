// Plan one edit: ask the model (attempt 1), check; on failure ask once more with the checker's errors
// appended at the END of the prompt (the library prefix stays byte-identical, so it is still cached);
// if attempt 2 fails too, use the automatic plan. Every attempt is returned for the eval.
// Compact mode is for a small local model: it reads one style's short catalog (src/compact-prompt.ts)
// instead of the library, answers in t1-compact lines under a grammar, and is checked the same way.
import { checkPlan, type CheckResult } from "./check.ts";
import { compactCatalog, compactMessages } from "./compact-prompt.ts";
import { parseCompact, T1_COMPACT_INSTRUCTIONS } from "./contracts/t1-compact.ts";
import { T1_INSTRUCTIONS, T1_INSTRUCTIONS_DIRECT, T1_INSTRUCTIONS_LEAN, T1_SCHEMA, T1_SCHEMA_LEAN, type EditPlan } from "./contracts/t1-plan.ts";
import { fallbackPlan } from "./fallback.ts";
import type { Library } from "./library.ts";
import { callModel, type Message } from "./model.ts";
import { buildMessages } from "./prompt.ts";
import type { ResolvedModel } from "./providers.ts";
import type { CallRecord } from "./log.ts";
import { packScope, type PackScope } from "./scope.ts";
import type { StyleIds } from "./grammar.ts";
import { renderTranscript, sentences, type Word } from "./transcript.ts";
import type { JsonSchema } from "./schema.ts";
import type { ClientRule } from "./rules/extract.ts";

/**
 * How T1 asks the model. Savant always reasons, and on T1 most of the wall time is reasoning, not
 * reading the context; the modes trade deliberation for speed. `parts` > 1 splits the transcript at
 * sentence ends and plans the parts in parallel (every part still sees the whole transcript).
 */
export interface T1Mode {
  name: string;
  instructions: string;
  schema: JsonSchema;
  maxOutputTokens?: number;
  parts: number;
  /** Start part 1 alone and the other parts this much later, so they can reuse its cached prefix. */
  staggerMs?: number;
  /** t1-compact answer from the short style catalog (use with compactWriter); `schema` is then unused. */
  compact?: boolean;
}

export const T1_MODES: Record<string, T1Mode> = {
  full: { name: "full", instructions: T1_INSTRUCTIONS, schema: T1_SCHEMA, parts: 1 },
  direct: { name: "direct", instructions: T1_INSTRUCTIONS_DIRECT, schema: T1_SCHEMA, parts: 1 },
  lean: { name: "lean", instructions: T1_INSTRUCTIONS_LEAN, schema: T1_SCHEMA_LEAN, maxOutputTokens: 6000, parts: 1 },
  split: { name: "split", instructions: T1_INSTRUCTIONS_LEAN, schema: T1_SCHEMA_LEAN, parts: 3, staggerMs: 3000 },
  compact: { name: "compact", instructions: T1_COMPACT_INSTRUCTIONS, schema: T1_SCHEMA, parts: 1, compact: true },
};

/**
 * The mode planEdit uses when none is given. "full" stays the default: plan quality comes before speed.
 * "direct" was 4-6x faster on pack S (37-62 s vs 212-253 s, eval/T1-MODES.md) but made half the picks on
 * c03 and broke a client rule, so it is kept only as an option.
 */
export const T1_DEFAULT: T1Mode = T1_MODES.full!;

export interface PlanJob {
  id: string;
  style: string;
  words: Word[];
  notes?: string;
}

/** Anything that turns messages into a candidate plan; the model by default, a stub in tests. */
export type PlanWriter = (messages: Message[], attempt: number, part?: number) => Promise<{ plan: EditPlan | null; error?: string; record?: CallRecord }>;

export interface Attempt {
  n: number;
  plan: EditPlan | null;
  check: CheckResult | null;
  error?: string;
  /** For split modes, the summed record (time = slowest part); `records` has each part. */
  record?: CallRecord;
  records?: CallRecord[];
}

export interface PlanResult {
  source: "model" | "fallback";
  plan: EditPlan;
  check: CheckResult;
  attempts: Attempt[];
}

export function jobText(job: PlanJob): string {
  return [`Style: ${job.style}`, job.notes ? `Notes: ${job.notes}` : "", "Transcript (index:word, one sentence per line):", renderTranscript(job.words)].filter(Boolean).join("\n");
}

export function modelWriter(model: ResolvedModel, meta: { task?: string; tag?: string; pack?: string; mode?: T1Mode } = {}): PlanWriter {
  const mode = meta.mode ?? T1_DEFAULT;
  return async (messages, attempt, part) => {
    const tag = `${meta.tag ?? ""}${mode.name === "full" ? "" : `@${mode.name}`}${part ? `.p${part}` : ""}#${attempt}`;
    const r = await callModel<EditPlan>({
      task: meta.task ?? "t1-plan",
      tag,
      pack: meta.pack,
      schema: mode.schema,
      schemaName: "edit_plan",
      messages,
      model,
      ...(mode.maxOutputTokens ? { maxOutputTokens: mode.maxOutputTokens } : {}),
    });
    return { plan: r.data, record: r.record, ...(r.ok ? {} : { error: r.record.error ?? r.schemaErrors.join("; ") }) };
  };
}

/**
 * A writer for compact mode: plain text under `grammar` (GBNF, src/grammar.ts compactGrammar), read back
 * with parseCompact. A reply with lines that cannot be read counts as a failed attempt, with those lines
 * as the error the retry sees.
 */
export function compactWriter(model: ResolvedModel, meta: { grammar?: string; tag?: string; pack?: string; maxOutputTokens?: number; log?: boolean } = {}): PlanWriter {
  return async (messages, attempt) => {
    const r = await callModel({
      task: "t1-compact",
      tag: `${meta.tag ?? ""}@compact#${attempt}`,
      pack: meta.pack,
      messages,
      model,
      ...(meta.grammar ? { grammar: meta.grammar } : {}),
      ...(meta.maxOutputTokens ? { maxOutputTokens: meta.maxOutputTokens } : {}),
      ...(meta.log === false ? { log: false } : {}),
    });
    if (!r.ok) return { plan: null, record: r.record, error: r.record.error ?? "no answer" };
    const parsed = parseCompact(r.text);
    if (parsed.errors.length) return { plan: null, record: r.record, error: `compact lines not readable: ${parsed.errors.slice(0, 5).join("; ")}` };
    return { plan: parsed.plan, record: r.record };
  };
}

/** Split word indexes into `n` runs of whole sentences with about the same number of words. */
export function splitParts(words: Word[], n: number): [number, number][] {
  const sents = sentences(words);
  if (n <= 1 || sents.length <= 1) return [[0, words.length - 1]];
  const per = words.length / Math.min(n, sents.length);
  const out: [number, number][] = [];
  let from = 0;
  for (const [, b] of sents) {
    if (b + 1 - from >= per * 0.85 && out.length < n - 1) {
      out.push([from, b]);
      from = b + 1;
    }
  }
  if (from <= words.length - 1) out.push([from, words.length - 1]);
  return out;
}

/** Merge part plans: format and hook from the first part, picks kept inside their own part, memory rules unioned. */
export function mergeParts(style: string, parts: [number, number][], plans: EditPlan[]): EditPlan {
  const picks = plans.flatMap((p, k) => {
    const [a, b] = parts[k]!;
    return p.picks.filter((x) => x.word_i >= a && x.word_i <= b).map((x) => ({ ...x, end_i: Math.min(Math.max(x.end_i, x.word_i), b) }));
  });
  picks.sort((x, y) => x.word_i - y.word_i);
  return {
    style,
    format_id: plans[0]!.format_id,
    hook_formula: plans[0]!.hook_formula,
    picks,
    memory_used: [...new Set(plans.flatMap((p) => p.memory_used))],
  };
}

/**
 * The compact-mode prompt and the ids its grammar allows. Training data (scripts/distill.ts), the local eval
 * and planEdit all build it here, so the small model is measured on the prompt it was trained on.
 */
export function compactPrompt(o: { job: PlanJob; library: string; lib: Library; rules?: ClientRule[]; memory?: string; scope?: PackScope; feedback?: string }): { ids: StyleIds; messages: Message[] } {
  const c = compactCatalog(o.lib, o.job.style, o.library, o.scope ?? packScope(o.library));
  return { ids: c.ids, messages: compactMessages({ catalog: c.text, rules: o.rules, memory: o.memory, job: jobText(o.job) + (o.feedback ?? "") }) };
}

/**
 * `library` is the pack the plan is checked against; full modes also send it as the prompt. `rules` are
 * client rules for compact mode, written as explicit lines (full modes carry them in `memory`).
 */
export async function planEdit(o: { job: PlanJob; library: string; memory?: string; rules?: ClientRule[]; lib: Library; writer: PlanWriter; attempts?: number; mode?: T1Mode }): Promise<PlanResult> {
  const mode = o.mode ?? T1_DEFAULT;
  const scope = packScope(o.library);
  const ctx = { lib: o.lib, scope, words: o.job.words, style: o.job.style };
  const attempts: Attempt[] = [];
  const parts = splitParts(o.job.words, mode.parts);
  let feedback = "";
  for (let n = 1; n <= (o.attempts ?? 2); n++) {
    let r: { plan: EditPlan | null; error?: string; record?: CallRecord; records?: CallRecord[] };
    if (mode.compact) {
      r = await o.writer(compactPrompt({ ...o, scope, feedback }).messages, n);
    } else if (parts.length === 1) {
      const messages = buildMessages({ library: o.library, memory: o.memory, instructions: mode.instructions, job: jobText(o.job) + feedback });
      r = await o.writer(messages, n);
    } else {
      const outs = await Promise.all(
        parts.map(async ([a, b], k) => {
          if (k > 0 && mode.staggerMs) await new Promise((res) => setTimeout(res, mode.staggerMs));
          const scopeLine =
            `\n\nPART ${k + 1} of ${parts.length}: plan picks only for words ${a}..${b}; the other parts are planned separately.` +
            (k === 0 ? " This part has the opening: choose format_id and hook_formula for the whole video." : " Still return format_id and hook_formula; they are taken from part 1.");
          const messages = buildMessages({ library: o.library, memory: o.memory, instructions: mode.instructions, job: jobText(o.job) + scopeLine + feedback });
          return o.writer(messages, n, k + 1);
        }),
      );
      const bad = outs.find((x) => !x.plan);
      const records = outs.flatMap((x) => (x.record ? [x.record] : []));
      r = bad
        ? { plan: null, error: bad.error ?? "a part returned no plan", records }
        : { plan: mergeParts(o.job.style, parts, outs.map((x) => x.plan!)), records };
      if (records.length) r.record = mergeRecords(records);
    }
    const check = r.plan ? checkPlan(r.plan, ctx) : null;
    attempts.push({ n, plan: r.plan, check, ...(r.error ? { error: r.error } : {}), ...(r.record ? { record: r.record } : {}), ...(r.records ? { records: r.records } : {}) });
    if (r.plan && check?.ok) return { source: "model", plan: r.plan, check, attempts };
    const problems = check ? check.errors : [r.error ?? "no answer"];
    feedback = `\n\nYour previous plan was rejected by the checker. Fix these and return the whole plan again:\n- ${problems.slice(0, 20).join("\n- ")}`;
  }
  const plan = fallbackPlan(o.lib, scope, o.job.style, o.job.words);
  return { source: "fallback", plan, check: checkPlan(plan, ctx), attempts };
}

/** One record for parallel part calls: tokens and cost add up, time is the slowest part (wall clock). */
function mergeRecords(rs: CallRecord[]): CallRecord {
  const sum = (k: keyof CallRecord) => rs.reduce((s, r) => s + (Number(r[k]) || 0), 0);
  const max = (k: keyof CallRecord) => Math.max(...rs.map((r) => Number(r[k]) || 0));
  const err = rs.find((r) => r.error)?.error;
  return {
    ...rs[0]!,
    tag: rs[0]!.tag?.replace(/\.p1#/, "#"),
    promptChars: sum("promptChars"),
    promptTokens: sum("promptTokens"),
    cachedTokens: sum("cachedTokens"),
    completionTokens: sum("completionTokens"),
    reasoningTokens: sum("reasoningTokens"),
    headersMs: max("headersMs"),
    firstChunkMs: max("firstChunkMs"),
    firstContentMs: max("firstContentMs"),
    totalMs: max("totalMs"),
    listUsd: sum("listUsd"),
    billedUsd: sum("billedUsd"),
    schemaOk: rs.every((r) => r.schemaOk),
    ...(err ? { error: err } : {}),
  };
}
