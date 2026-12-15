// Client rules from review comments, by code. The comments are read oldest first, one sentence at a time;
// a later sentence of the same kind replaces an earlier one ("keep text to five words" after "three words"),
// and a few phrasings lift a rule ("flash frames are fine again", "captions back on").
//
// This is the deterministic side of T6 (contracts/t6-rules.ts): the model contract has the same rule shape
// and its checker holds the model's quotes to the same comments. English only (Suarga's client comments are
// in English); a sentence that matches nothing is a one-off note and is skipped.
import { normWord } from "../transcript.ts";
import { BOUNDS, ruleKey, type ClientComment, type ClientRule } from "./types.ts";

const NUM_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
const NUM = `(\\d+(?:\\.\\d+)?|${NUM_WORDS.join("|")}|a|half a)`;
const SEC = "(?:s|secs?|seconds?)\\b";

/** "3", "three", "2.5", "a" (= 1), "half a" (= 0.5). */
export function parseNumber(s: string): number | null {
  const t = s.toLowerCase().trim();
  if (t === "a") return 1;
  if (t === "half a") return 0.5;
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t);
  const i = NUM_WORDS.indexOf(t);
  return i >= 0 ? i : null;
}

/** Comment text split into sentences (". ", "! ", "? " and line breaks). */
export function sentencesOf(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// Words that name a thing on screen rather than a spoken word ("the logo has to be on screen").
const NOT_A_WORD = new Set(["it", "this", "that", "they", "these", "those", "everything", "something", "text", "logo", "brand", "name", "word", "captions", "caption", "title", "cta", "link", "url", "face", "product"]);

const NEG = /\b(never|no|not|don't|dont|do not|can't|cannot|can never|must not|mustn't|stop|avoid|without)\b/i;
const QUOTED = `["“'‘]?([\\p{L}\\p{N}][\\p{L}\\p{N}'’-]*)["”'’]?`;

const RE = {
  maxWords: new RegExp(`\\b${NUM}\\s+words?\\b`, "i"),
  maxCue: /\b(max|maximum|at most|no more than|up to|or fewer|or less|limit|cap|keep|tops|only)\b/i,
  textCue: /\b(text|texts|screen|on-screen|onscreen|caption|captions|title|titles|headline|headlines|graphic|graphics|overlay|overlays)\b/i,
  bannedA: new RegExp(`\\b(?:never|not|don't|dont|do not|can't|cannot|can never|must not|mustn't|no)\\b.*?\\b(?:show|put|use|write|display|have|see)\\b.*?\\bthe word\\s+${QUOTED}`, "iu"),
  bannedB: new RegExp(`\\bthe word\\s+${QUOTED}\\s+(?:is|stays|must stay|has to stay)\\s+(?:banned|off[- ]?screen|off|forbidden|not allowed)`, "iu"),
  bannedC: new RegExp(`\\b(?:never|don't|dont|do not|no)\\s+(?:show|put|write|display)?\\s*["“'‘]([\\p{L}\\p{N}'’-]+)["”'’]\\s+on[- ]?screen`, "iu"),
  mustA: new RegExp(`(?:\\bthe (?:name|word|brand)\\s+)?${QUOTED}\\s+(?:has to|must|needs to|should always|always has to|always needs to)\\s+(?:be\\s+)?(?:on[- ]?screen|shown|visible|appear)`, "iu"),
  mustB: new RegExp(`\\b(?:show|put|display)\\s+(?:the (?:name|word|brand)\\s+)?${QUOTED}\\s+on[- ]?screen`, "iu"),
  mustCue: /\b(always|whenever|every time|each time|must|has to|needs to)\b/i,
  flash: /\bflash(?:es|ing)?\b|\bstrobe/i,
  flashNeg: /\b(never|no more|no|stop|don't|dont|do not|avoid|hate|headache|drop|remove|without|kill|lose|cut out)\b/i,
  flashLift: /\bflash(?:es|ing)?(?:[- ](?:frames?|cuts?))?\s+(?:are|is)\s+(?:fine|ok|okay|allowed|back)\b|\b(?:bring back|you can use|feel free to use)\b.*\bflash/i,
  gapA: new RegExp(`\\bat least\\s+${NUM}\\s*${SEC}\\s*(?:between|apart|of (?:air|space|room))`, "i"),
  gapB: new RegExp(`\\b(?:one|1|a single)\\s+(?:effect|cut|graphic|pick|element|edit|thing|overlay|pop-?up|move)s?\\s+(?:every|per|each)\\s+${NUM}\\s*${SEC}`, "i"),
  gapC: new RegExp(`\\bspace\\b.*?\\b${NUM}\\s*${SEC}`, "i"),
  captionOff:
    /\b(?:no|turn off|switch off|drop|remove|without|kill|lose|get rid of|don't (?:want|need|use|add)|dont (?:want|need|use|add)|do not (?:want|need|use|add)|stop (?:using|adding))\s+(?:the\s+|any\s+)?(?:running\s+|burned[- ]in\s+|auto[- ]?)?(?:captions?|subtitles?|subs)\b|\b(?:captions?|subtitles?)\s+(?:off|stay off|must go)\b/i,
  captionLift: /\b(?:captions?|subtitles?)\s+(?:back on|are back|can come back|are fine again)\b|\bturn (?:the )?(?:captions?|subtitles?) (?:back )?on\b|\bbring (?:the )?(?:captions?|subtitles?) back\b/i,
};

const wordOf = (raw: string | undefined): string | null => {
  const w = normWord(raw ?? "");
  return w && !NOT_A_WORD.has(w) ? w : null;
};

/** The rules one sentence states (usually none or one), and the rule kinds it lifts. */
export function rulesInSentence(s: string, video?: number): { rules: ClientRule[]; lift: ClientRule["kind"][] } {
  const source = video === undefined ? { quote: s } : { video, quote: s };
  const rules: ClientRule[] = [];
  const lift: ClientRule["kind"][] = [];

  // Word rules first: "never show the word X" is a ban, not a must-show.
  for (const re of [RE.bannedA, RE.bannedB, RE.bannedC]) {
    const w = wordOf(re.exec(s)?.[1]);
    if (w) {
      rules.push({ kind: "banned_word", word: w, source });
      break;
    }
  }
  if (!rules.length && !NEG.test(s)) {
    const a = RE.mustA.exec(s);
    const b = a ? null : RE.mustB.exec(s);
    const w = wordOf((a ?? b)?.[1]);
    if (w && (a || RE.mustCue.test(s))) rules.push({ kind: "must_show", word: w, source });
  }

  const mw = RE.maxWords.exec(s);
  if (mw && RE.maxCue.test(s) && RE.textCue.test(s)) {
    const n = parseNumber(mw[1]!);
    if (n !== null && Number.isInteger(n) && n >= BOUNDS.max_words[0] && n <= BOUNDS.max_words[1]) rules.push({ kind: "max_words", n, source });
  }

  if (RE.flashLift.test(s)) lift.push("no_flash");
  else if (RE.flash.test(s) && RE.flashNeg.test(s)) rules.push({ kind: "no_flash", source });

  const g = RE.gapA.exec(s) ?? RE.gapB.exec(s) ?? RE.gapC.exec(s);
  if (g) {
    const n = parseNumber(g[1]!);
    if (n !== null && n >= BOUNDS.min_gap[0] && n <= BOUNDS.min_gap[1]) rules.push({ kind: "min_gap", n, source });
  }

  if (RE.captionLift.test(s)) lift.push("caption_off");
  else if (RE.captionOff.test(s)) rules.push({ kind: "caption_off", source });

  return { rules, lift };
}

/** Standing rules after reading every comment in order; the latest sentence of each rule is its source. */
export function extractRules(comments: readonly ClientComment[]): ClientRule[] {
  const live = new Map<string, ClientRule>();
  for (const c of comments)
    for (const s of sentencesOf(c.text)) {
      const { rules, lift } = rulesInSentence(s, c.video);
      for (const k of lift) live.delete(k);
      for (const r of rules) {
        const key = ruleKey(r);
        live.delete(key);
        live.set(key, r);
      }
    }
  return [...live.values()];
}
