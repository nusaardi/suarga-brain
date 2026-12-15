// T6, client rules: the model reads a workspace's review comments and returns the standing rules in them,
// each with the sentence it came from. The checker holds every quote to the comment it cites, so a rule
// the client never stated cannot get in. The same shape comes out of the code extractor (src/rules/extract.ts),
// which is also the fallback when the model's answer fails twice.
import { normWord } from "../transcript.ts";
import type { JsonSchema } from "../schema.ts";
import { BOUNDS, RULE_KINDS, ruleKey, type ClientComment, type ClientRule, type RuleKind } from "../rules/types.ts";

export interface T6Rule {
  kind: RuleKind;
  /** max_words / min_gap: the number; 0 for every other kind. */
  n: number;
  /** must_show / banned_word: the word; "" for every other kind. */
  word: string;
  /** Number of the past video whose comment states the rule (the latest one when it was said twice). */
  video: number;
  /** The sentence from that comment, copied exactly. */
  quote: string;
}

export interface T6Output {
  rules: T6Rule[];
}

export const T6_SCHEMA: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["rules"],
  properties: {
    rules: {
      type: "array",
      maxItems: 30,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["kind", "n", "word", "video", "quote"],
        properties: {
          kind: { type: "string", enum: RULE_KINDS },
          n: { type: "number", minimum: 0, maximum: 30 },
          word: { type: "string", maxLength: 40 },
          video: { type: "integer", minimum: 0 },
          quote: { type: "string", maxLength: 300 },
        },
      },
    },
  },
};

export const T6_INSTRUCTIONS = `
Read the client's review comments in WORKSPACE MEMORY (one line per past video: v<number> ... | client: <comment>)
and return the standing rules the client set for every future video. Only these kinds exist:
- max_words: on-screen text length; n = most words in one on-screen text.
- must_show: a word that must be on screen whenever it is spoken; word = that word.
- banned_word: a word that must never be on screen (saying it may be fine); word = that word.
- no_flash: no flash frames or strobes.
- min_gap: room between edits; n = fewest seconds between two edits.
- caption_off: no running captions.
For each rule: n is 0 and word is "" when the kind takes none; video is the number of the video whose comment
states it; quote is that sentence copied exactly. A later comment that changes a rule replaces it (cite the later
one); a later comment that lifts a rule removes it. One-off notes about a single video ("trim the pause",
"music slightly loud") are not rules. Return an empty list when there are none.
`.trim();

export interface T6Check {
  ok: boolean;
  errors: string[];
  warnings: string[];
  rules: ClientRule[];
}

const squash = (s: string) =>
  s
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** Check a T6 answer against the comments it was given; `rules` holds the answer as client rules. */
export function checkT6(out: T6Output, comments: readonly ClientComment[]): T6Check {
  const errors: string[] = [];
  const warnings: string[] = [];
  const rules: ClientRule[] = [];
  const byVideo = new Map<number, string>();
  for (const c of comments) if (c.video !== undefined) byVideo.set(c.video, `${byVideo.get(c.video) ?? ""} ${c.text}`);
  const all = squash(comments.map((c) => c.text).join(" "));
  const seen = new Map<string, number>();
  (out.rules ?? []).forEach((r, i) => {
    const at = `rule ${i + 1} (${r.kind})`;
    if (!(RULE_KINDS as readonly string[]).includes(r.kind)) {
      errors.push(`${at}: kind must be one of ${RULE_KINDS.join(", ")}`);
      return;
    }
    const quote = squash(r.quote ?? "");
    if (!quote) errors.push(`${at}: quote is empty`);
    else if (byVideo.size) {
      const c = byVideo.get(r.video);
      if (c === undefined) errors.push(`${at}: video ${r.video} has no comment`);
      else if (!squash(c).includes(quote)) errors.push(`${at}: the quote is not in the comment on video ${r.video}`);
    } else if (!all.includes(quote)) errors.push(`${at}: the quote is not in the comments`);

    const rule: ClientRule = { kind: r.kind, source: byVideo.size ? { video: r.video, quote: r.quote.trim() } : { quote: r.quote.trim() } };
    if (r.kind === "max_words" || r.kind === "min_gap") {
      const [lo, hi] = BOUNDS[r.kind];
      if (typeof r.n !== "number" || r.n < lo || r.n > hi || (r.kind === "max_words" && !Number.isInteger(r.n)))
        errors.push(`${at}: n ${r.n} must be ${r.kind === "max_words" ? "a whole number" : "a number"} from ${lo} to ${hi}`);
      else rule.n = r.n;
    } else if (r.n) warnings.push(`${at}: n ${r.n} ignored (${r.kind} takes no number)`);
    if (r.kind === "must_show" || r.kind === "banned_word") {
      const w = normWord(r.word ?? "");
      if (!w || /\s/.test(r.word.trim())) errors.push(`${at}: word must be one word`);
      else if (quote && !quote.split(/\s+/).map(normWord).some((t) => t === w || t.replace(/s$/, "") === w))
        errors.push(`${at}: word "${r.word}" is not in its quote`);
      else rule.word = w;
    } else if ((r.word ?? "").trim()) warnings.push(`${at}: word "${r.word}" ignored (${r.kind} takes no word)`);

    const key = ruleKey({ kind: r.kind, ...(rule.word ? { word: rule.word } : {}) });
    const first = seen.get(key);
    if (first !== undefined) errors.push(`${at}: same rule as rule ${first} (keep only the latest)`);
    else seen.set(key, i + 1);
    rules.push(rule);
  });
  return { ok: errors.length === 0, errors: errors.slice(0, 30), warnings, rules: errors.length ? [] : rules };
}

/** Client rules as a T6 answer (to compare code and model, and for tests). */
export function toT6(rules: readonly ClientRule[]): T6Output {
  return { rules: rules.map((r) => ({ kind: r.kind, n: r.n ?? 0, word: r.word ?? "", video: r.source.video ?? 0, quote: r.source.quote })) };
}
