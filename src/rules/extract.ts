// Client rules from review comments. A client says a standing direction once ("three words max", "never
// show the word guaranteed"); it is turned into an explicit rule here with fixed patterns, stored once, and
// checked on every plan by code (src/rules/check.ts) instead of hoping the model reads it in a long memory.
// Comments that carry no pattern are returned as `unparsed` for the T6 contract (a model turns them into
// rules); plain approval ("Approved as is.") is `ignored`.
import { normWord } from "../transcript.ts";

/** One standing rule. `check` names the code check; `source` is the comment it came from. */
export type ClientRule = (
  | { check: "max_words"; n: number }
  | { check: "must_show"; word: string }
  | { check: "banned_word"; word: string }
  | { check: "no_flash" }
  | { check: "no_technique"; technique: string }
  | { check: "min_gap"; seconds: number }
  | { check: "caption_off" }
) & { id?: string; source?: string };

export type RuleCheck = ClientRule["check"];
export const RULE_CHECKS: readonly RuleCheck[] = ["max_words", "must_show", "banned_word", "no_flash", "no_technique", "min_gap", "caption_off"];

export interface Extracted {
  rules: ClientRule[];
  /** Comments that look like direction but match no pattern (input for T6), each once. */
  unparsed: string[];
  /** Comments that only approve or praise, each once. */
  ignored: string[];
}

const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const ID_NUMBERS = ["nol", "satu", "dua", "tiga", "empat", "lima", "enam", "tujuh", "delapan", "sembilan", "sepuluh"];
const N = String.raw`(\d+(?:[.,]\d+)?|${[...NUMBER_WORDS, ...ID_NUMBERS].join("|")})`;
const WORD = String.raw`["“'‘]?([\p{L}\p{N}][\p{L}\p{N}'’-]*)["”'’]?`;

function toNumber(s: string): number {
  const w = s.toLowerCase();
  const i = NUMBER_WORDS.indexOf(w);
  if (i >= 0) return i;
  const j = ID_NUMBERS.indexOf(w);
  if (j >= 0) return j;
  return Number(w.replace(",", "."));
}

const NEGATION = /\b(never|not|no|don'?t|do not|doesn'?t|can'?t|cannot|stop|without|avoid|jangan|tanpa|tidak|nggak|gak|dilarang|hindari)\b|n't\b/i;
const ON_SCREEN = /\bon[- ]screen\b|\bdi layar\b|\btampil/i;

const MAX_WORDS = [
  new RegExp(String.raw`\b${N}[- ]words?\s+(?:max(?:imum)?|or (?:less|fewer)|at most|tops|limit)\b`, "iu"),
  new RegExp(String.raw`\b(?:at most|max(?:imum)?|no more than|up to|keep [^.]*?to)\s+${N}\s+words?\b`, "iu"),
  new RegExp(String.raw`\b(?:maks(?:imal|imum)?|paling banyak|tidak lebih dari)\s+${N}\s+kata\b`, "iu"),
];
const MIN_GAP = [
  new RegExp(String.raw`\b(?:at least|minimum|min\.?)\s+${N}\s*(?:s|secs?|seconds?)\s+(?:between|apart)\b`, "iu"),
  new RegExp(String.raw`\b(?:no|not)\s+(?:faster|more often)\s+than\s+(?:once\s+)?every\s+${N}\s*(?:s|secs?|seconds?)\b`, "iu"),
  new RegExp(String.raw`\bjeda\s+(?:minimal|min\.?|paling sedikit)\s+${N}\s*(?:s|detik)\b`, "iu"),
];
const MUST_SHOW = [
  new RegExp(String.raw`\b(?:whenever|every time|each time)\s+(?:I|we|they|you)\s+(?:say|says|mention|mentions)\s+${WORD}`, "iu"),
  new RegExp(String.raw`\b(?:the\s+)?(?:name|word|brand(?: name)?|logo)\s+${WORD}\s+(?:has to|must|should|needs to)\s+(?:be|appear|stay)\s+on[- ]screen`, "iu"),
  new RegExp(String.raw`\balways\s+(?:show|put)\s+(?:the\s+(?:name|word)\s+)?${WORD}\s+on[- ]screen`, "iu"),
  new RegExp(String.raw`\b(?:setiap|tiap)\s+(?:aku|saya|kami)\s+(?:bilang|sebut|menyebut)\s+${WORD}`, "iu"),
];
const BANNED_WORD = [
  new RegExp(String.raw`\b(?:show|put|write|display)\s+(?:the\s+word\s+)${WORD}\s+on[- ]screen`, "iu"),
  new RegExp(String.raw`\bthe\s+word\s+${WORD}\b[^.]*\bon[- ]screen`, "iu"),
  new RegExp(String.raw`\b(?:show|put|write|display)\s+${WORD}\s+on[- ]screen`, "iu"),
  new RegExp(String.raw`\bkata\s+${WORD}\s+(?:di layar|tampil)`, "iu"),
];
const FLASH = /\bflash(?:es|[- ]?(?:frames?|cuts?))\b|\bkilatan putih\b/i;
const FLASH_DISLIKE = /\bheadache|hate|annoying|too much\b/i;
const CAPTIONS = /\b(?:no|turn off|switch off|without|remove|drop|kill|disable|hide|lose)\s+(?:the\s+|all\s+)?(?:captions?|subtitles?|subs)\b|\b(?:captions?|subtitles?)\s+off\b|\btanpa\s+(?:caption|subtitle|teks)\b|\bmatikan\s+(?:caption|subtitle)\b/i;

const PRAISE = /\b(approved|love|great|perfect|nice|lgtm|ship it|good pace|keep this energy|well done)\b|^(fine|good|great|ok(?:ay)?|mantap|oke)\b|\b(?:is|are|looks?)\s+(?:fine|perfect|great|good)\b/i;
const DIRECTIVE = /\b(swap|trim|cut|remove|add|change|make|use|never|always|don'?t|do not|could be|should|too|more|less|brighter|darker|louder|quieter|slower|faster|shorter|longer|instead|jangan|ganti|tambah|kurangi|buang)\b/i;

const sentencesOf = (text: string) => text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);

/** Rules one sentence states. */
function sentenceRules(s: string, techniques: string[]): ClientRule[] {
  const out: ClientRule[] = [];
  const negated = NEGATION.test(s);
  for (const re of MAX_WORDS) {
    const m = re.exec(s);
    if (m) {
      const n = toNumber(m[1]!);
      if (Number.isInteger(n) && n >= 1 && n <= 20) out.push({ check: "max_words", n });
      break;
    }
  }
  for (const re of MIN_GAP) {
    const m = re.exec(s);
    if (m) {
      const seconds = toNumber(m[1]!);
      if (seconds > 0 && seconds <= 60) out.push({ check: "min_gap", seconds });
      break;
    }
  }
  if (FLASH.test(s) && (negated || FLASH_DISLIKE.test(s))) out.push({ check: "no_flash" });
  if (CAPTIONS.test(s)) out.push({ check: "caption_off" });
  for (const t of techniques) {
    if (t === "flash-frame" || !new RegExp(String.raw`(^|[^\w-])${t.replace(/[-]/g, "[- ]")}($|[^\w-])`, "i").test(s)) continue;
    if (negated) out.push({ check: "no_technique", technique: t });
  }
  if (ON_SCREEN.test(s) || /\bkata\b/i.test(s)) {
    const banned = negated ? BANNED_WORD.map((re) => re.exec(s)).find(Boolean) : null;
    if (banned) out.push({ check: "banned_word", word: banned[1]! });
    else if (!negated)
      for (const re of MUST_SHOW) {
        const m = re.exec(s);
        if (m) {
          out.push({ check: "must_show", word: m[1]! });
          break;
        }
      }
  }
  return out;
}

const key = (r: ClientRule): string => {
  switch (r.check) {
    case "must_show":
    case "banned_word":
      return `word:${normWord(r.word)}`;
    case "no_technique":
      return `technique:${r.technique}`;
    default:
      return r.check;
  }
};

/**
 * Comments in time order (oldest first) to rules. A later comment replaces an earlier rule of the same
 * kind ("five words max" after "three words max"), and a word rule replaces the opposite one for that word.
 * `techniques` (library ids) lets "no slow-push-in" become a no_technique rule.
 */
export function extractRules(comments: string[], opts: { techniques?: Iterable<string> } = {}): Extracted {
  const techniques = [...(opts.techniques ?? [])].sort((a, b) => b.length - a.length);
  const byKey = new Map<string, ClientRule>();
  const unparsed: string[] = [];
  const ignored: string[] = [];
  for (const raw of comments) {
    const comment = raw.replace(/\s+/g, " ").trim();
    if (!comment) continue;
    const found = sentencesOf(comment).flatMap((s) => sentenceRules(s, techniques));
    if (!found.length) {
      const sents = sentencesOf(comment);
      if (sents.every((s) => PRAISE.test(s) && !DIRECTIVE.test(s))) ignored.push(comment);
      else unparsed.push(comment);
      continue;
    }
    for (const r of found) {
      const k = key(r);
      byKey.delete(k);
      byKey.set(k, { ...r, source: comment });
    }
  }
  return { rules: [...byKey.values()], unparsed: [...new Set(unparsed)], ignored: [...new Set(ignored)] };
}

/** A stable id for a rule (its own `id` when it has one). */
export function ruleId(r: ClientRule): string {
  if (r.id) return r.id;
  switch (r.check) {
    case "max_words":
      return `max-words-${r.n}`;
    case "must_show":
      return `must-show-${normWord(r.word)}`;
    case "banned_word":
      return `banned-word-${normWord(r.word)}`;
    case "no_technique":
      return `no-${r.technique}`;
    case "min_gap":
      return `min-gap-${r.seconds}s`;
    case "no_flash":
      return "no-flash-frame";
    case "caption_off":
      return "caption-off";
  }
}

/** The rule as one line of direction for a prompt. */
export function describeRule(r: ClientRule): string {
  switch (r.check) {
    case "max_words":
      return `Every on-screen text has at most ${r.n} word${r.n === 1 ? "" : "s"}.`;
    case "must_show":
      return `Whenever "${r.word}" is spoken, show ${r.word} on screen.`;
    case "banned_word":
      return `Never show the word "${r.word}" on screen (saying it is fine).`;
    case "no_flash":
      return "Never use flash-frame.";
    case "no_technique":
      return `Never use ${r.technique}.`;
    case "min_gap":
      return `At least ${r.seconds} s between two picks.`;
    case "caption_off":
      return "No caption picks (captions are off).";
  }
}

/** Client rules as a prompt block, one rule per line; "" when there are none. */
export function renderRules(rules: ClientRule[]): string {
  return rules.map((r) => `- ${describeRule(r)}`).join("\n");
}
