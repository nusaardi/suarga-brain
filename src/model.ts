// Provider-neutral model client: OpenAI-compatible Chat Completions, streamed, with a flat JSON-schema
// answer, or plain text constrained by a GBNF grammar for a local model (t1-compact). Transport errors (429, 5xx, network) are retried here; answers that fail the schema or the plan
// checker are retried one level up (src/plan.ts), because that retry changes the prompt.
//
// node:https is used instead of fetch: fetch's client gives up after ~300 s without a byte, and a
// multi-million-token prefill can take longer than that before the first chunk.
import { request } from "node:https";
import { request as requestHttp } from "node:http";
import { costOf, resolveModel, type ResolvedModel } from "./providers.ts";
import { logCall, type CallRecord } from "./log.ts";
import { validate, wireSchema, type JsonSchema } from "./schema.ts";
import { estimateTokens } from "./tokens.ts";

export interface Message {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface CallOptions {
  task: string;
  messages: Message[];
  /** JSON answer: sent as `response_format: json_schema` and validated. Leave out for a text answer. */
  schema?: JsonSchema;
  schemaName?: string;
  /** Text answer: a GBNF grammar sent as the `grammar` field (llama.cpp server; others may ignore it). */
  grammar?: string;
  model?: string | ResolvedModel;
  /** Free-form label stored with the call (case id, pack size, ...). */
  tag?: string;
  pack?: string;
  maxOutputTokens?: number;
  timeoutMs?: number;
  transportTries?: number;
  log?: boolean;
}

export interface CallResult<T = unknown> {
  ok: boolean;
  data: T | null;
  text: string;
  schemaErrors: string[];
  record: CallRecord;
}

// Prompt tokens of calls in flight, shared by every call in this process. SubQ rejects a request with 429
// "Concurrent input tokens limit exceeded" when the prompts it is serving at once add up past its cap,
// so a call waits here until it fits (a call bigger than the cap runs alone).
let inFlight = 0;
const inFlightWaiters: (() => void)[] = [];
async function acquireInFlight(limit: number | undefined, tokens: number): Promise<void> {
  if (!limit) return;
  while (inFlight > 0 && inFlight + tokens > limit) await new Promise<void>((r) => inFlightWaiters.push(r));
  inFlight += tokens;
}
function releaseInFlight(limit: number | undefined, tokens: number): void {
  if (!limit) return;
  inFlight -= tokens;
  for (const w of inFlightWaiters.splice(0)) w();
}

// Rolling 60 s window of prompt tokens sent, shared by every call in this process.
const sent: { at: number; tokens: number }[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function throttle(limit: number | undefined, tokens: number): Promise<void> {
  if (!limit) return;
  const cap = limit * 0.95;
  for (;;) {
    const now = Date.now();
    while (sent.length && now - sent[0]!.at > 61_000) sent.shift();
    const used = sent.reduce((s, x) => s + x.tokens, 0);
    if (used + tokens <= cap || sent.length === 0) break;
    const wait = 61_000 - (now - sent[0]!.at);
    process.stderr.write(`[throttle] ${Math.round(used / 1000)}k tokens in the last minute; waiting ${Math.ceil(wait / 1000)} s\n`);
    await sleep(Math.max(500, wait));
  }
  sent.push({ at: Date.now(), tokens });
}

interface StreamOut {
  status: number;
  retryAfterMs: number;
  errorBody: string;
  content: string;
  finishReason: string;
  usage: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number }; completion_tokens_details?: { reasoning_tokens?: number } } | null;
  headersMs: number;
  firstChunkMs: number;
  firstContentMs: number;
}

function post(url: string, apiKey: string, body: string, timeoutMs: number): Promise<StreamOut> {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const u = new URL(url);
    const out: StreamOut = { status: 0, retryAfterMs: 0, errorBody: "", content: "", finishReason: "", usage: null, headersMs: 0, firstChunkMs: 0, firstContentMs: 0 };
    const send = u.protocol === "http:" ? requestHttp : request;
    const req = send(
      u,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "text/event-stream",
          ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
          "content-length": Buffer.byteLength(body),
        },
      },
      (res) => {
        out.status = res.statusCode ?? 0;
        out.headersMs = Date.now() - t0;
        const ra = Number(res.headers["retry-after"]);
        if (Number.isFinite(ra) && ra > 0) out.retryAfterMs = ra * 1000;
        res.setEncoding("utf8");
        let buf = "";
        res.on("data", (chunk: string) => {
          if (!out.firstChunkMs) out.firstChunkMs = Date.now() - t0;
          if (out.status !== 200) {
            out.errorBody += chunk;
            return;
          }
          buf += chunk;
          let nl: number;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!line.startsWith("data:")) continue;
            const data = line.slice(5).trim();
            if (data === "[DONE]") continue;
            try {
              const j = JSON.parse(data) as {
                choices?: { delta?: { content?: string | null }; finish_reason?: string | null }[];
                usage?: StreamOut["usage"];
              };
              const ch = j.choices?.[0];
              const piece = ch?.delta?.content;
              if (piece) {
                if (!out.firstContentMs) out.firstContentMs = Date.now() - t0;
                out.content += piece;
              }
              if (ch?.finish_reason) out.finishReason = ch.finish_reason;
              if (j.usage) out.usage = j.usage;
            } catch {
              /* partial or keep-alive line */
            }
          }
        });
        res.on("end", () => resolve(out));
        res.on("error", reject);
      },
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`timeout after ${timeoutMs} ms`)));
    req.on("error", reject);
    req.end(body);
  });
}

/** Pull the first JSON object out of a reply (some models wrap it in prose or fences). */
export function parseJson(text: string): unknown {
  const t = text.trim();
  try {
    return JSON.parse(t);
  } catch {
    const a = t.indexOf("{");
    const b = t.lastIndexOf("}");
    if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
    throw new Error("no JSON object in reply");
  }
}

export async function callModel<T = unknown>(o: CallOptions): Promise<CallResult<T>> {
  const rm = typeof o.model === "object" ? o.model : resolveModel(o.model);
  const { model } = rm;
  const promptChars = o.messages.reduce((s, m) => s + m.content.length, 0);
  const body: Record<string, unknown> = {
    model: model.id,
    messages: o.messages,
    stream: true,
    stream_options: { include_usage: true },
  };
  if (o.schema) body.response_format = { type: "json_schema", json_schema: { name: o.schemaName ?? "answer", strict: true, schema: wireSchema(o.schema) } };
  if (o.grammar) body.grammar = o.grammar;
  if (model.reasoningEffort) body.reasoning_effort = model.reasoningEffort;
  // Savant caps reasoning + answer with `max_tokens` (its docs say not to send max_completion_tokens).
  if (o.maxOutputTokens) body.max_tokens = o.maxOutputTokens;
  const payload = JSON.stringify(body);

  const tries = o.transportTries ?? 4;
  const timeoutMs = o.timeoutMs ?? 30 * 60_000;
  let s: StreamOut | null = null;
  let error = "";
  let n = 0;
  const started = Date.now();
  // Time spent waiting in our own queues (throttle, in-flight cap) is not the model's time.
  let queuedMs = 0;
  const estTokens = estimateTokens(promptChars);
  const inFlightCap = model.limits?.concurrentInputTokens;
  for (n = 1; n <= tries; n++) {
    const q0 = Date.now();
    await throttle(model.limits?.inputTokensPerMin, estTokens);
    await acquireInFlight(inFlightCap, estTokens);
    queuedMs += Date.now() - q0;
    try {
      s = await post(`${rm.baseUrl}/chat/completions`, rm.apiKey, payload, timeoutMs);
      if (s.status === 200) {
        error = "";
        break;
      }
      error = `HTTP ${s.status}: ${s.errorBody.slice(0, 400)}`;
      if (s.status !== 429 && s.status < 500) break;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      releaseInFlight(inFlightCap, estTokens);
    }
    if (n < tries) {
      // A concurrency 429 clears only when another long call ends, so it waits much longer than a burst 429.
      const concurrent = /concurrent/i.test(error);
      const wait = Math.max(s?.retryAfterMs ?? 0, concurrent ? 60_000 * n : 2000 * 2 ** (n - 1));
      queuedMs += wait;
      process.stderr.write(`[model] ${error.slice(0, 160)}; retry ${n + 1}/${tries} in ${Math.round(wait / 1000)} s\n`);
      await sleep(wait);
    }
  }
  const totalMs = Date.now() - started - queuedMs;

  const usage = s?.usage ?? null;
  const promptTokens = usage?.prompt_tokens ?? 0;
  const cachedTokens = usage?.prompt_tokens_details?.cached_tokens ?? 0;
  const completionTokens = usage?.completion_tokens ?? 0;
  const reasoningTokens = usage?.completion_tokens_details?.reasoning_tokens ?? 0;
  const cost = costOf(model, { promptTokens, cachedTokens, completionTokens });

  let data: unknown = null;
  let schemaErrors: string[] = [];
  const text = s?.content ?? "";
  if (!error) {
    if (s?.finishReason === "length") schemaErrors = ["reply cut off (finish_reason=length)"];
    else if (!o.schema) {
      if (!text.trim()) schemaErrors = ["empty reply"];
    } else {
      try {
        data = parseJson(text);
        schemaErrors = validate(o.schema, data);
      } catch (e) {
        schemaErrors = [`not JSON: ${e instanceof Error ? e.message : String(e)}`];
      }
    }
  }
  const record: CallRecord = {
    at: new Date(started).toISOString(),
    task: o.task,
    ...(o.tag ? { tag: o.tag } : {}),
    provider: rm.provider,
    model: model.id,
    ...(o.pack ? { pack: o.pack } : {}),
    promptChars,
    promptTokens,
    cachedTokens,
    completionTokens,
    reasoningTokens,
    headersMs: s?.headersMs ?? 0,
    firstChunkMs: s?.firstChunkMs ?? 0,
    firstContentMs: s?.firstContentMs ?? 0,
    totalMs,
    finishReason: s?.finishReason ?? "",
    listUsd: cost.listUsd,
    billedUsd: cost.billedUsd,
    transportTries: n > tries ? tries : n,
    schemaOk: !error && schemaErrors.length === 0,
    ...(error ? { error } : schemaErrors.length ? { error: schemaErrors.slice(0, 5).join("; ") } : {}),
  };
  if (o.log !== false) logCall(record);
  const ok = record.schemaOk;
  return { ok, data: ok ? (data as T) : null, text, schemaErrors, record };
}
