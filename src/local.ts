// A local model (llama.cpp server, vLLM, LM Studio, Ollama: any OpenAI-compatible Chat Completions endpoint)
// planning in compact mode. The request carries the style's GBNF grammar (src/grammar.ts), so the server can
// only write ids the checker accepts; the answer is read with parseCompact and held to the same T1 checker and
// the same client-rule checker as the big model. Nothing here talks to a paid API: the endpoint must be on this
// machine or a private network unless the caller says otherwise.
//
// Settings (env):
//   LOCAL_BASE_URL       e.g. http://127.0.0.1:8080/v1 (required)
//   LOCAL_MODEL          model name the server expects (default "local")
//   LOCAL_API_KEY        sent as Bearer when the server wants one (default none)
//   LOCAL_GRAMMAR_FIELD  request field for the grammar: "grammar" (llama.cpp, default) or e.g. "guided_grammar" (vLLM)
//   LOCAL_MAX_TOKENS     answer cap (default 1500); LOCAL_TIMEOUT_MS (default 300000); LOCAL_TEMPERATURE (default 0)
import { checkPlan, type CheckResult } from "./check.ts";
import { compactMessages, styleCatalog, type CompactJob } from "./compact-job.ts";
import { parseCompact } from "./contracts/t1-compact.ts";
import type { EditPlan } from "./contracts/t1-plan.ts";
import { compactGrammar, styleIds } from "./grammar.ts";
import type { Library } from "./library.ts";
import type { Message } from "./model.ts";
import { checkRules, ruleErrors, type RuleResult } from "./rules/check.ts";
import type { ClientRule } from "./rules/types.ts";
import type { PackScope } from "./scope.ts";

export interface LocalConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
  grammarField: string;
  maxTokens: number;
  timeoutMs: number;
  temperature: number;
}

/** Hosts that are this machine or a private network (no paid API lives there). */
export function isLocalHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (h === "localhost" || h === "::1" || h.endsWith(".local") || h.endsWith(".localhost") || h === "host.docker.internal") return true;
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

export function localConfig(env: Record<string, string | undefined> = process.env, opts: { allowRemote?: boolean } = {}): LocalConfig {
  const raw = env.LOCAL_BASE_URL?.trim();
  if (!raw) throw new Error("LOCAL_BASE_URL is not set (e.g. http://127.0.0.1:8080/v1 for a llama.cpp server)");
  const u = new URL(raw);
  if (!opts.allowRemote && !isLocalHost(u.hostname))
    throw new Error(`LOCAL_BASE_URL host ${u.hostname} is not local; this harness only calls local models (pass --allow-remote to override)`);
  const num = (v: string | undefined, d: number) => (v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : d);
  return {
    baseUrl: raw.replace(/\/+$/, ""),
    model: env.LOCAL_MODEL || "local",
    apiKey: env.LOCAL_API_KEY || "",
    grammarField: env.LOCAL_GRAMMAR_FIELD || "grammar",
    maxTokens: num(env.LOCAL_MAX_TOKENS, 1500),
    timeoutMs: num(env.LOCAL_TIMEOUT_MS, 300_000),
    temperature: num(env.LOCAL_TEMPERATURE, 0),
  };
}

export interface LocalReply {
  text: string;
  finishReason: string;
  promptTokens: number;
  completionTokens: number;
  ms: number;
  error?: string;
}

/** One non-streamed chat call; `extra` goes into the request body as is (the grammar field). */
export async function localChat(cfg: LocalConfig, messages: Message[], extra: Record<string, unknown> = {}): Promise<LocalReply> {
  const t0 = Date.now();
  const body = { model: cfg.model, messages, temperature: cfg.temperature, max_tokens: cfg.maxTokens, stream: false, ...extra };
  const out: LocalReply = { text: "", finishReason: "", promptTokens: 0, completionTokens: 0, ms: 0 };
  try {
    const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(cfg.timeoutMs),
    });
    const txt = await res.text();
    if (!res.ok) out.error = `HTTP ${res.status}: ${txt.slice(0, 300)}`;
    else {
      const j = JSON.parse(txt) as { choices?: { message?: { content?: string | null }; finish_reason?: string | null }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
      out.text = j.choices?.[0]?.message?.content ?? "";
      out.finishReason = j.choices?.[0]?.finish_reason ?? "";
      out.promptTokens = j.usage?.prompt_tokens ?? 0;
      out.completionTokens = j.usage?.completion_tokens ?? 0;
    }
  } catch (e) {
    out.error = e instanceof Error ? e.message : String(e);
  }
  out.ms = Date.now() - t0;
  return out;
}

export const LOCAL_MODES = ["compact"] as const;
export type LocalMode = (typeof LOCAL_MODES)[number];

export interface LocalAttempt {
  n: number;
  reply: LocalReply;
  plan: EditPlan | null;
  parseErrors: string[];
  check: CheckResult | null;
  rules: RuleResult[];
  /** Parse errors, then checker errors, then broken client rules. */
  errors: string[];
}

export interface LocalRun {
  ok: boolean;
  passFirst: boolean;
  attempts: LocalAttempt[];
  grammarChars: number;
}

export interface LocalJob extends CompactJob {
  id: string;
  rules: ClientRule[];
}

/** Plan one job on the local model: compact prompt + grammar, parse, T1 checker, client rules; retry with the errors. */
export async function runLocal(cfg: LocalConfig, job: LocalJob, ctx: { lib: Library; scope: PackScope }, o: { mode?: LocalMode; attempts?: number } = {}): Promise<LocalRun> {
  const mode = o.mode ?? "compact";
  if (!(LOCAL_MODES as readonly string[]).includes(mode)) throw new Error(`mode ${mode} is not one of ${LOCAL_MODES.join(", ")}`);
  const grammar = compactGrammar(styleIds(ctx.lib, job.style, ctx.scope, { refs: false }));
  const messages = compactMessages({ job, rules: job.rules, catalog: styleCatalog(ctx.lib, job.style, ctx.scope) });
  const attempts: LocalAttempt[] = [];
  let feedback = "";
  for (let n = 1; n <= (o.attempts ?? 1); n++) {
    const msgs = feedback ? [messages[0]!, { ...messages[1]!, content: messages[1]!.content + feedback }] : messages;
    const reply = await localChat(cfg, msgs, { [cfg.grammarField]: grammar });
    const a: LocalAttempt = { n, reply, plan: null, parseErrors: [], check: null, rules: [], errors: [] };
    if (reply.error) a.errors.push(reply.error);
    else {
      if (reply.finishReason === "length") a.parseErrors.push("reply cut off (finish_reason=length)");
      const parsed = parseCompact(reply.text);
      a.parseErrors.push(...parsed.errors);
      if (parsed.plan.picks.length) {
        a.plan = parsed.plan;
        a.check = checkPlan(parsed.plan, { lib: ctx.lib, scope: ctx.scope, words: [...job.words], style: job.style });
        a.rules = checkRules(parsed.plan, job.words, job.rules);
      }
      a.errors.push(...a.parseErrors, ...(a.check?.errors ?? []), ...ruleErrors(a.rules));
    }
    attempts.push(a);
    if (!a.errors.length) return { ok: true, passFirst: n === 1, attempts, grammarChars: grammar.length };
    feedback = `\n\nYour previous plan was rejected. Fix these and write the whole plan again:\n- ${a.errors.slice(0, 20).join("\n- ")}\n`;
  }
  return { ok: false, passFirst: false, attempts, grammarChars: grammar.length };
}
