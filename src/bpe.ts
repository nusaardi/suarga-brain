// A small reader for byte-level BPE tokenizers in Hugging Face `tokenizer.json` form (Qwen2/Qwen3, GPT-2
// style), enough to count tokens exactly without a dependency: NFC normalizer, the Split regex and ByteLevel
// pre-tokenizers, merges as "a b" strings or [a, b] pairs, added tokens matched first. Decoding and
// offsets are not needed here and are left out.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./env.ts";

interface PreTokenizerJson {
  type: string;
  pretokenizers?: PreTokenizerJson[];
  pattern?: { Regex?: string; String?: string };
  behavior?: string;
  invert?: boolean;
  add_prefix_space?: boolean;
  use_regex?: boolean;
}

interface TokenizerJson {
  added_tokens?: { id: number; content: string }[];
  normalizer?: { type: string; normalizers?: { type: string }[] } | null;
  pre_tokenizer?: PreTokenizerJson | null;
  model: { type?: string; vocab: Record<string, number>; merges: (string | [string, string])[]; ignore_merges?: boolean };
}

export interface Tokenizer {
  encode(text: string): number[];
  count(text: string): number;
  vocabSize: number;
}

/** GPT-2's reversible map from bytes to printable characters. */
function byteChars(): string[] {
  const bs: number[] = [];
  for (let b = 33; b <= 126; b++) bs.push(b);
  for (let b = 161; b <= 172; b++) bs.push(b);
  for (let b = 174; b <= 255; b++) bs.push(b);
  const cs = [...bs];
  let n = 0;
  for (let b = 0; b < 256; b++)
    if (!bs.includes(b)) {
      bs.push(b);
      cs.push(256 + n++);
    }
  const out: string[] = new Array(256);
  bs.forEach((b, i) => (out[b] = String.fromCodePoint(cs[i]!)));
  return out;
}

const GPT2_SPLIT = String.raw`'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+`;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

type Step = (pieces: string[]) => string[];

/** Split every piece by a regex, keeping both the matches and the text between them (behavior Isolated). */
function splitStep(pattern: string): Step {
  const re = new RegExp(pattern, "gu");
  return (pieces) =>
    pieces.flatMap((p) => {
      const out: string[] = [];
      let last = 0;
      for (const m of p.matchAll(re)) {
        if (!m[0]) continue;
        if (m.index! > last) out.push(p.slice(last, m.index));
        out.push(m[0]);
        last = m.index! + m[0].length;
      }
      if (last < p.length) out.push(p.slice(last));
      return out;
    });
}

function preSteps(p: PreTokenizerJson | null | undefined): { steps: Step[]; prefixSpace: boolean } {
  if (!p) return { steps: [], prefixSpace: false };
  if (p.type === "Sequence") {
    const parts = (p.pretokenizers ?? []).map(preSteps);
    return { steps: parts.flatMap((x) => x.steps), prefixSpace: parts.some((x) => x.prefixSpace) };
  }
  if (p.type === "Split") {
    if (p.invert) throw new Error("Split with invert is not supported");
    if (p.behavior && p.behavior !== "Isolated") throw new Error(`Split behavior ${p.behavior} is not supported`);
    const pat = p.pattern?.Regex ?? (p.pattern?.String !== undefined ? escapeRe(p.pattern.String) : null);
    if (pat === null) throw new Error("Split without a pattern");
    return { steps: [splitStep(pat)], prefixSpace: false };
  }
  if (p.type === "ByteLevel") return { steps: p.use_regex === false ? [] : [splitStep(GPT2_SPLIT)], prefixSpace: !!p.add_prefix_space };
  throw new Error(`pre-tokenizer ${p.type} is not supported`);
}

function normalizerOf(n: TokenizerJson["normalizer"]): (s: string) => string {
  if (!n) return (s) => s;
  const types = n.type === "Sequence" ? (n.normalizers ?? []).map((x) => x.type) : [n.type];
  for (const t of types) if (!["NFC", "NFD", "NFKC", "NFKD"].includes(t)) throw new Error(`normalizer ${t} is not supported`);
  return (s) => types.reduce((acc, t) => acc.normalize(t as "NFC"), s);
}

export function tokenizerFromJson(json: TokenizerJson): Tokenizer {
  if (json.model.type && json.model.type !== "BPE") throw new Error(`model ${json.model.type} is not BPE`);
  const vocab = new Map(Object.entries(json.model.vocab));
  const ranks = new Map<string, number>();
  json.model.merges.forEach((m, i) => {
    const [a, b] = typeof m === "string" ? (m.split(" ") as [string, string]) : m;
    ranks.set(`${a}\u0000${b}`, i);
  });
  const bytes = byteChars();
  const normalize = normalizerOf(json.normalizer);
  const { steps, prefixSpace } = preSteps(json.pre_tokenizer);
  const added = (json.added_tokens ?? []).filter((t) => t.content).sort((a, b) => b.content.length - a.content.length);
  const addedRe = added.length ? new RegExp(`(${added.map((t) => escapeRe(t.content)).join("|")})`) : null;
  const addedIds = new Map(added.map((t) => [t.content, t.id]));
  const cache = new Map<string, number[]>();
  const encoder = new TextEncoder();

  const bpe = (piece: string): number[] => {
    const hit = cache.get(piece);
    if (hit) return hit;
    const chars = [...encoder.encode(piece)].map((b) => bytes[b]!);
    const whole = chars.join("");
    let out: number[];
    if (json.model.ignore_merges && vocab.has(whole)) out = [vocab.get(whole)!];
    else {
      let sym = chars;
      while (sym.length > 1) {
        let best = Infinity;
        for (let i = 0; i < sym.length - 1; i++) {
          const r = ranks.get(`${sym[i]}\u0000${sym[i + 1]}`);
          if (r !== undefined && r < best) best = r;
        }
        if (best === Infinity) break;
        const next: string[] = [];
        for (let i = 0; i < sym.length; i++) {
          if (i < sym.length - 1 && ranks.get(`${sym[i]}\u0000${sym[i + 1]}`) === best) {
            next.push(sym[i]! + sym[i + 1]!);
            i++;
          } else next.push(sym[i]!);
        }
        sym = next;
      }
      out = sym.map((s) => vocab.get(s) ?? -1);
    }
    if (cache.size < 200_000) cache.set(piece, out);
    return out;
  };

  const encodePlain = (text: string): number[] => {
    if (!text) return [];
    let pieces = [normalize(text)];
    if (prefixSpace && !pieces[0]!.startsWith(" ")) pieces[0] = ` ${pieces[0]}`;
    for (const step of steps) pieces = step(pieces);
    return pieces.flatMap(bpe);
  };

  const encode = (text: string): number[] => {
    if (!addedRe) return encodePlain(text);
    return text.split(addedRe).flatMap((part, i) => (i % 2 ? [addedIds.get(part)!] : encodePlain(part)));
  };

  return { encode, count: (t) => encode(t).length, vocabSize: vocab.size + added.length };
}

export function loadTokenizer(path: string): Tokenizer {
  return tokenizerFromJson(JSON.parse(readFileSync(path, "utf8")) as TokenizerJson);
}

/** Where to find tokenizer.json: `--tokenizer <path>`, else QWEN_TOKENIZER, else models/qwen/tokenizer.json. */
export function tokenizerPath(argv: string[] = process.argv.slice(2), env: NodeJS.ProcessEnv = process.env): string {
  const i = argv.indexOf("--tokenizer");
  if (i >= 0 && argv[i + 1]) return argv[i + 1]!;
  return env.QWEN_TOKENIZER || join(ROOT, "models/qwen/tokenizer.json");
}

/** The tokenizer when the file exists, else null (callers decide whether that is an error). */
export function findTokenizer(argv?: string[], env?: NodeJS.ProcessEnv): { path: string; tokenizer: Tokenizer | null } {
  const path = tokenizerPath(argv, env);
  return { path, tokenizer: existsSync(path) ? loadTokenizer(path) : null };
}
