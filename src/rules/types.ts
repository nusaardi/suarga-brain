// Client rules: the standing direction a client gives in review comments ("keep text to three words",
// "never show the word guaranteed"), as data a checker can hold a plan to. One shape for every source:
// the code extractor (extract.ts), the model contract (contracts/t6-rules.ts) and the checker (check.ts).

export const RULE_KINDS = ["max_words", "must_show", "banned_word", "no_flash", "min_gap", "caption_off"] as const;
export type RuleKind = (typeof RULE_KINDS)[number];

export interface ClientRule {
  kind: RuleKind;
  /** max_words: most words in one on-screen text. min_gap: fewest seconds between two picks. */
  n?: number;
  /** must_show / banned_word: the word, lower case letters and digits (normWord). */
  word?: string;
  /** Where the client said it: the comment's video number (when known) and the sentence, verbatim. */
  source: { video?: number; quote: string };
}

/** A client comment in time order (older first). `video` is the past video it was left on. */
export interface ClientComment {
  video?: number;
  text: string;
}

/** Technique ids that flash the frame (no_flash). */
export const FLASH_IDS: ReadonlySet<string> = new Set(["flash-frame", "backdrop-strobe"]);
/** Object and technique ids that put running captions on screen (caption_off). */
export const CAPTION_IDS: ReadonlySet<string> = new Set(["captions", "caption-kinetik"]);

/** Bounds a rule's number must sit in (the T6 checker and the extractor use the same). */
export const BOUNDS: Record<"max_words" | "min_gap", [number, number]> = { max_words: [1, 12], min_gap: [0.5, 30] };

/** One line per rule, as the model reads it in a job ("rule max_words 3"). */
export function ruleLine(r: ClientRule): string {
  switch (r.kind) {
    case "max_words":
      return `max_words ${r.n}: every on-screen text has at most ${r.n} words`;
    case "min_gap":
      return `min_gap ${r.n}: at least ${r.n} s between the starts of two picks`;
    case "must_show":
      return `must_show ${r.word}: when "${r.word}" is spoken, show it on screen`;
    case "banned_word":
      return `banned_word ${r.word}: never show "${r.word}" on screen (saying it is fine)`;
    case "no_flash":
      return "no_flash: no flash frames or strobes";
    case "caption_off":
      return "caption_off: no running captions";
  }
}

/** Same rule (kind, and word for word rules): a later one replaces an earlier one. */
export const ruleKey = (r: Pick<ClientRule, "kind" | "word">) => (r.word ? `${r.kind}:${r.word}` : r.kind);
