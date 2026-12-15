// T6, client rules: the comments src/rules/extract.ts could not read become structured rules. The model only
// classifies; the rules it returns are checked on every plan by code (src/rules/check.ts), like the ones the
// patterns found. A comment with no standing direction (a one-off fix, a note about music) gets "none".
import { RULE_CHECKS, type ClientRule } from "../rules/extract.ts";
import type { JsonSchema } from "../schema.ts";

export interface RuleAnswerItem {
  /** 1-based number of the comment in the JOB. */
  comment: number;
  check: ClientRule["check"] | "none";
  /** The word for must_show / banned_word, else "". */
  word: string;
  /** Words for max_words, seconds for min_gap, else 0. */
  number: number;
  /** Technique id for no_technique, else "". */
  technique: string;
  why: string;
}
export interface RuleAnswer {
  rules: RuleAnswerItem[];
}

export const T6_SCHEMA: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["rules"],
  properties: {
    rules: {
      type: "array",
      minItems: 1,
      maxItems: 60,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["comment", "check", "word", "number", "technique", "why"],
        properties: {
          comment: { type: "integer", minimum: 1 },
          check: { type: "string", enum: [...RULE_CHECKS, "none"] },
          word: { type: "string", maxLength: 40 },
          number: { type: "number", minimum: 0, maximum: 60 },
          technique: { type: "string", maxLength: 60 },
          why: { type: "string", maxLength: 160 },
        },
      },
    },
  },
};

export const T6_INSTRUCTIONS = `
The JOB lists numbered review comments a client left on past videos. Turn each STANDING direction (one that
should hold for every future video) into a rule the code can check. Give every comment at least one item.
check is one of:
- max_words: on-screen text has at most "number" words.
- must_show: whenever "word" is spoken, it must be on screen.
- banned_word: "word" must never be on screen (saying it may be fine).
- no_flash: never use flash frames.
- no_technique: never use the TECHNIQUES id in "technique".
- min_gap: at least "number" seconds between two picks.
- caption_off: no captions.
- none: no standing direction (praise, or a fix for that one video only).
Leave word "", number 0 and technique "" when the check does not use them. why: a few words.
`.trim();

export function t6Job(comments: string[]): string {
  return ["Comments (oldest first):", ...comments.map((c, i) => `${i + 1}. ${c.replace(/\s+/g, " ").trim()}`)].join("\n");
}

export function checkRuleAnswer(a: RuleAnswer, comments: string[], techniques: Iterable<string>): string[] {
  const errors: string[] = [];
  const tech = new Set(techniques);
  const seen = new Set<number>();
  a.rules.forEach((r, k) => {
    const at = `item ${k + 1}`;
    if (!Number.isInteger(r.comment) || r.comment < 1 || r.comment > comments.length) {
      errors.push(`${at}: comment ${r.comment} does not exist (1-${comments.length})`);
      return;
    }
    seen.add(r.comment);
    if ((r.check === "must_show" || r.check === "banned_word") && !/^[\p{L}\p{N}][\p{L}\p{N}'-]*$/u.test(r.word.trim())) errors.push(`${at}: ${r.check} needs one word`);
    if (r.check === "max_words" && (!Number.isInteger(r.number) || r.number < 1 || r.number > 20)) errors.push(`${at}: max_words needs a whole number 1-20`);
    if (r.check === "min_gap" && !(r.number > 0 && r.number <= 60)) errors.push(`${at}: min_gap needs seconds above 0`);
    if (r.check === "no_technique" && !tech.has(r.technique)) errors.push(`${at}: "${r.technique}" is not a technique id`);
  });
  for (let i = 1; i <= comments.length; i++) if (!seen.has(i)) errors.push(`comment ${i} has no item`);
  return errors;
}

/** The answer's rules, with the comment each came from as `source` ("none" items are dropped). */
export function rulesFromAnswer(a: RuleAnswer, comments: string[]): ClientRule[] {
  const out: ClientRule[] = [];
  for (const r of a.rules) {
    const source = comments[r.comment - 1];
    const base = source ? { source } : {};
    switch (r.check) {
      case "max_words":
      case "min_gap":
        out.push(r.check === "max_words" ? { check: r.check, n: r.number, ...base } : { check: r.check, seconds: r.number, ...base });
        break;
      case "must_show":
      case "banned_word":
        out.push({ check: r.check, word: r.word.trim(), ...base });
        break;
      case "no_technique":
        out.push({ check: r.check, technique: r.technique, ...base });
        break;
      case "no_flash":
      case "caption_off":
        out.push({ check: r.check, ...base });
        break;
      case "none":
        break;
    }
  }
  return out;
}
