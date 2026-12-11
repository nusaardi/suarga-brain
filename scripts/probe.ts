// Proof calls for F1/F2, graded by needle retrieval so a "schema-valid" answer also has to be right.
//   node scripts/probe.ts cache   two identical calls on pack S; the second must report cached tokens,
//                                 and the first one calibrates chars/token in packs/manifest.json
//   node scripts/probe.ts 1m      ~1M-token prompt (pack L cut at an item boundary)
//   node scripts/probe.ts 4m      ~3.8M-token prompt (pack XL, cut only if it would not fit)
//   --model <id>                  any model from src/providers.ts (default: BRAIN_MODEL or Savant)
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadEnv, ROOT } from "../src/env.ts";
import { callModel } from "../src/model.ts";
import { buildMessages, fitPack, packText, type PackName } from "../src/prompt.ts";
import { resolveModel } from "../src/providers.ts";
import type { JsonSchema } from "../src/schema.ts";
import { writeRun } from "../src/log.ts";

loadEnv();
const mode = process.argv[2] ?? "cache";
const mi = process.argv.indexOf("--model");
const rm = resolveModel(mi > 0 ? process.argv[mi + 1] : undefined);

const SCHEMA: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["answers"],
  properties: {
    answers: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["n", "id"],
        properties: { n: { type: "integer" }, id: { type: "string", maxLength: 120 } },
      },
    },
  },
};

interface Needle {
  q: string;
  id: string;
}

/** Lines of one section inside a (possibly truncated) pack. */
function sectionLines(pack: string, name: string): string[] {
  const head = pack.indexOf(`\n=== ${name.toUpperCase()} (`);
  if (head < 0) return [];
  const start = pack.indexOf("\n", head + 2) + 1;
  const end = pack.indexOf("\n\n===", start);
  return pack.slice(start, end < 0 ? undefined : end).split("\n").filter(Boolean);
}

/** Pick an item at a relative depth inside a section and turn it into a question with a known id. */
function needle(pack: string, section: string, depth: number): Needle | null {
  const lines = sectionLines(pack, section);
  if (!lines.length) return null;
  const line = lines[Math.min(lines.length - 1, Math.floor(lines.length * depth))]!;
  if (section === "assets") {
    const m = /^\[([^\]]+)\] (.*)$/.exec(line);
    return m ? { q: `Which asset id is described exactly as: "${m[2]!.slice(0, 220)}"?`, id: m[1]! } : null;
  }
  if (section === "hooks") {
    const m = /^\[([^\]]+)\] \S+ ([^:]+?): "(.*?)"/.exec(line);
    return m ? { q: `Which hook id has this spoken hook (niche/formula "${m[2]}"): "${m[3]!.slice(0, 200)}"?`, id: m[1]! } : null;
  }
  if (section === "references") {
    const o = JSON.parse(line) as { ref: string; title: string; brand: string };
    return { q: `Which reference card id is titled "${o.title}" (brand ${o.brand})?`, id: o.ref };
  }
  if (section === "techniques") {
    const o = JSON.parse(line) as { id: string; name: string; industry?: string };
    return { q: `Which technique id has the name "${o.name}"?`, id: o.id };
  }
  return null;
}

function plan(): { pack: PackName; tokens: number; needles: Needle[] } {
  if (mode === "cache") return { pack: "S", tokens: Infinity, needles: [] };
  if (mode === "1m") return { pack: "L", tokens: 1_000_000, needles: [] };
  if (mode === "4m") return { pack: "XL", tokens: 3_800_000, needles: [] };
  throw new Error(`unknown mode ${mode} (cache | 1m | 4m)`);
}

const p = plan();
const library = Number.isFinite(p.tokens) ? fitPack(packText(p.pack), p.tokens) : packText(p.pack);
const wanted: [string, number][] =
  mode === "cache"
    ? [["techniques", 0.2], ["techniques", 0.8]]
    : mode === "1m"
      ? [["techniques", 0.5], ["references", 0.1], ["references", 0.9], ["assets", 0.95]]
      : [["references", 0.5], ["assets", 0.05], ["assets", 0.98], ["hooks", 0.5], ["hooks", 0.99]];
const needles = wanted.map(([s, d]) => needle(library, s, d)).filter((x): x is Needle => !!x);

const instructions = [
  "Answer each numbered question with the exact id as it appears in the library (without brackets).",
  "Return one answer per question, with n = the question number. If an id is not in the library, return an empty string.",
].join("\n");
const job = needles.map((x, i) => `${i + 1}. ${x.q}`).join("\n");
const messages = buildMessages({ library, instructions, job });

const calls = mode === "cache" ? 2 : 1;
const results = [];
for (let c = 1; c <= calls; c++) {
  process.stderr.write(`[probe ${mode}] call ${c}/${calls}: ${(library.length / 1e6).toFixed(2)}M chars of pack ${p.pack} -> ${rm.model.id}\n`);
  const r = await callModel<{ answers: { n: number; id: string }[] }>({
    task: `probe-${mode}`,
    tag: `call${c}`,
    pack: p.pack,
    schema: SCHEMA,
    schemaName: "needle_answers",
    messages,
    model: rm,
  });
  const got = new Map((r.data?.answers ?? []).map((a) => [a.n, a.id.replace(/^\[|\]$/g, "").trim()]));
  const graded = needles.map((x, i) => ({ n: i + 1, expect: x.id, got: got.get(i + 1) ?? "", right: got.get(i + 1)?.replace(/^\[|\]$/g, "") === x.id }));
  const rec = r.record;
  results.push({ record: rec, graded });
  process.stderr.write(
    `  ok=${r.ok} prompt=${rec.promptTokens} cached=${rec.cachedTokens} out=${rec.completionTokens} (reasoning ${rec.reasoningTokens})` +
      ` headers=${rec.headersMs}ms first=${rec.firstContentMs}ms total=${rec.totalMs}ms list=$${rec.listUsd.toFixed(4)} billed=$${rec.billedUsd.toFixed(4)}` +
      ` needles ${graded.filter((g) => g.right).length}/${graded.length}${rec.error ? ` error=${rec.error.slice(0, 200)}` : ""}\n`,
  );
  if (c === 1 && rec.promptTokens > 0) calibrate(messages.reduce((s, m) => s + m.content.length, 0), rec.promptTokens, rm.model.id);
}
console.log(writeRun(`probe-${mode}-${rm.model.id}`, { mode, model: rm.model.id, packChars: library.length, results }));

/** Store the measured chars/token so pack sizes and context fits use the real tokenizer ratio. */
function calibrate(chars: number, tokens: number, model: string): void {
  const path = join(ROOT, "packs/manifest.json");
  const m = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown> & { tokensMeasured?: Record<string, unknown> };
  const ratio = Math.round((chars / tokens) * 1000) / 1000;
  m.calibration = { charsPerToken: ratio, from: `${model} prompt_tokens on probe-${mode} (${chars} chars / ${tokens} tokens)` };
  m.tokensMeasured = { ...(m.tokensMeasured ?? {}), [`probe-${mode}:${p.pack}`]: { model, chars, promptTokens: tokens } };
  writeFileSync(path, JSON.stringify(m, null, 2) + "\n");
  process.stderr.write(`  calibration: ${ratio} chars/token (re-run \`npm run packs\` to refresh the size table)\n`);
}
