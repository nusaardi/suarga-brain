// Provider and model registry. The brain is not tied to one model: every task (T1-T6) talks to an
// OpenAI-compatible Chat Completions endpoint, and the model is one setting.
//
// Settings (env, all optional):
//   BRAIN_PROVIDER  subq | openai | openrouter | gemini | custom   (default subq)
//   BRAIN_MODEL     model id                                         (default subq-savant-1.4)
//   BRAIN_BASE_URL  override the provider's base URL
//   BRAIN_API_KEY   key; falls back to the provider's own variable (SUBQ_API_KEY for subq)
// A model missing from MODELS can still be used: give BRAIN_CONTEXT, BRAIN_PRICE_IN, BRAIN_PRICE_OUT,
// BRAIN_PRICE_CACHED (USD per million tokens) and BRAIN_IMAGES=1 if it accepts images.
//
// A local model (llama.cpp llama-server, vLLM, Ollama, LM Studio: any OpenAI-compatible server) is the
// "local" provider: BRAIN_PROVIDER=local, or localModel() directly (eval/local.ts). Its settings:
//   LOCAL_BASE_URL  e.g. http://127.0.0.1:8080/v1                     (required)
//   LOCAL_MODEL     model name the server expects                      (default "local")
//   LOCAL_API_KEY   only if the server asks for one
//   LOCAL_CONTEXT   context window in tokens                           (default 32768)
// The server must be on this machine or a private network, so a local run cannot reach a paid API by
// mistake. LOCAL_ALLOW_REMOTE=1 (or `--allow-remote` in eval/local.ts) lifts that.
import { loadEnv } from "./env.ts";

export interface ProviderSpec {
  id: string;
  baseUrl: string;
  keyEnv: string;
}

export interface ModelSpec {
  id: string;
  provider: string;
  /** Total context window in tokens (prompt + reasoning + output). */
  context: number;
  /** USD per million tokens. `cachedIn` applies to prompt tokens served from the provider's prefix cache. */
  price: { in: number; cachedIn: number; out: number };
  images: boolean;
  /** Sends `reasoning_effort` (models that always reason). */
  reasoningEffort?: "low" | "medium" | "high";
  /** Billed price is zero before this instant (launch promos); list price is still logged. */
  freeUntil?: string;
  /** Limits used by the client-side throttle. */
  limits?: { inputTokensPerMin?: number; requestsPerMin?: number; concurrent?: number; concurrentInputTokens?: number };
  note?: string;
}

export const PROVIDERS: Record<string, ProviderSpec> = {
  subq: { id: "subq", baseUrl: "https://api.subq.ai/v1", keyEnv: "SUBQ_API_KEY" },
  openai: { id: "openai", baseUrl: "https://api.openai.com/v1", keyEnv: "OPENAI_API_KEY" },
  openrouter: { id: "openrouter", baseUrl: "https://openrouter.ai/api/v1", keyEnv: "OPENROUTER_API_KEY" },
  gemini: { id: "gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", keyEnv: "GEMINI_API_KEY" },
  custom: { id: "custom", baseUrl: "", keyEnv: "BRAIN_API_KEY" },
  local: { id: "local", baseUrl: "", keyEnv: "LOCAL_API_KEY" },
};

export const MODELS: Record<string, ModelSpec> = {
  "subq-savant-1.4": {
    id: "subq-savant-1.4",
    provider: "subq",
    context: 4_000_000,
    price: { in: 0.1, cachedIn: 0.01, out: 0.5 },
    images: false,
    reasoningEffort: "low",
    freeUntil: "2026-12-13T23:59:59+07:00",
    // concurrentInputTokens: SubQ returned 429 "Concurrent input tokens limit exceeded" when several 2M-3.5M
    // prompts were in flight together (eval run, 10 Dec 2026); 4M keeps one large prompt at a time.
    limits: { inputTokensPerMin: 5_000_000, requestsPerMin: 250, concurrent: 10, concurrentInputTokens: 4_000_000 },
    note: "Always reasons; temperature is fixed; tool_choice only auto/none, so plans use json_schema output.",
  },
  "gpt-4.1-mini": {
    id: "gpt-4.1-mini",
    provider: "openai",
    context: 1_047_576,
    price: { in: 0.4, cachedIn: 0.1, out: 1.6 },
    images: true,
  },
  "gemini-2.5-flash": {
    id: "gemini-2.5-flash",
    provider: "gemini",
    context: 1_048_576,
    price: { in: 0.3, cachedIn: 0.075, out: 2.5 },
    images: true,
    reasoningEffort: "low",
  },
};

export interface ResolvedModel {
  model: ModelSpec;
  baseUrl: string;
  apiKey: string;
  provider: string;
}

const num = (v: string | undefined) => (v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : undefined);

/** Hosts that are this machine or a private network (no paid API lives there). */
export function isLocalHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (h === "localhost" || h === "::1" || h.endsWith(".local") || h.endsWith(".localhost") || h === "host.docker.internal") return true;
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

/**
 * A model on a local OpenAI-compatible server, from LOCAL_* settings (pure: reads only `env`). Free.
 * Refuses a host that is not local unless `allowRemote` or LOCAL_ALLOW_REMOTE=1.
 */
export function localModel(env: NodeJS.ProcessEnv = process.env, modelId?: string, opts: { allowRemote?: boolean } = {}): ResolvedModel {
  const baseUrl = (env.LOCAL_BASE_URL ?? "").trim().replace(/\/+$/, "");
  if (!baseUrl) throw new Error("LOCAL_BASE_URL is not set (for llama-server: http://127.0.0.1:8080/v1).");
  let host: string;
  try {
    host = new URL(baseUrl).hostname;
  } catch {
    throw new Error(`LOCAL_BASE_URL is not a URL: ${baseUrl}`);
  }
  if (!opts.allowRemote && env.LOCAL_ALLOW_REMOTE !== "1" && !isLocalHost(host))
    throw new Error(`LOCAL_BASE_URL host ${host} is not local. Local runs only call a server on this machine or a private network (set LOCAL_ALLOW_REMOTE=1 or pass --allow-remote to override).`);
  const model: ModelSpec = {
    id: modelId || env.LOCAL_MODEL || "local",
    provider: "local",
    context: num(env.LOCAL_CONTEXT) ?? 32_768,
    price: { in: 0, cachedIn: 0, out: 0 },
    images: false,
  };
  return { model, baseUrl, apiKey: env.LOCAL_API_KEY ?? "", provider: "local" };
}

/** Resolve the model to call. `modelId` (e.g. from a CLI flag) wins over BRAIN_MODEL. */
export function resolveModel(modelId?: string): ResolvedModel {
  loadEnv();
  if (process.env.BRAIN_PROVIDER === "local") return localModel(process.env, modelId);
  const id = modelId || process.env.BRAIN_MODEL || process.env.SUBQ_MODEL || "subq-savant-1.4";
  const known = MODELS[id];
  const providerId = process.env.BRAIN_PROVIDER || known?.provider || "subq";
  const provider = PROVIDERS[providerId];
  if (!provider) throw new Error(`Unknown BRAIN_PROVIDER "${providerId}". Known: ${Object.keys(PROVIDERS).join(", ")}`);
  const model: ModelSpec = known ?? {
    id,
    provider: providerId,
    context: num(process.env.BRAIN_CONTEXT) ?? 128_000,
    price: {
      in: num(process.env.BRAIN_PRICE_IN) ?? 0,
      cachedIn: num(process.env.BRAIN_PRICE_CACHED) ?? num(process.env.BRAIN_PRICE_IN) ?? 0,
      out: num(process.env.BRAIN_PRICE_OUT) ?? 0,
    },
    images: process.env.BRAIN_IMAGES === "1",
  };
  const baseUrl = (process.env.BRAIN_BASE_URL || (providerId === "subq" ? process.env.SUBQ_BASE_URL : "") || provider.baseUrl).replace(/\/+$/, "");
  if (!baseUrl) throw new Error("BRAIN_BASE_URL is required for the custom provider.");
  const apiKey = process.env.BRAIN_API_KEY || process.env[provider.keyEnv] || "";
  if (!apiKey) throw new Error(`No API key: set BRAIN_API_KEY or ${provider.keyEnv} in .env.`);
  return { model, baseUrl, apiKey, provider: providerId };
}

/** Context budget for a pack: the model's window minus room for reasoning and output. */
export function promptBudget(m: ModelSpec, reserve = 64_000): number {
  return Math.max(0, m.context - reserve);
}

export interface Cost {
  /** List price of the call. */
  listUsd: number;
  /** What the call is billed (0 during a promo). */
  billedUsd: number;
}

export function costOf(m: ModelSpec, u: { promptTokens: number; cachedTokens: number; completionTokens: number }, at = new Date()): Cost {
  const fresh = Math.max(0, u.promptTokens - u.cachedTokens);
  const listUsd = (fresh * m.price.in + u.cachedTokens * m.price.cachedIn + u.completionTokens * m.price.out) / 1_000_000;
  const free = m.freeUntil !== undefined && at.getTime() <= Date.parse(m.freeUntil);
  return { listUsd: round6(listUsd), billedUsd: free ? 0 : round6(listUsd) };
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
