// The automatic plan used when the model fails twice. Deterministic: it reads each sentence, matches it
// against the style's scriptMap ("when the script says X, use object Y") and puts the sentence's own
// opening words on screen. Plain, but it always passes the checker.
import type { EditPlan, Pick } from "./contracts/t1-plan.ts";
import type { Library } from "./library.ts";
import type { PackScope } from "./scope.ts";
import { normWord, sentences, type Word } from "./transcript.ts";

const NUMBER = /^(\d[\d.,%]*|one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|million|percent)$/;
const LIST = /\b(first|second|third|step|steps|ways|things|mistakes|reasons|tips)\b/;
const QUOTE = /\b(said|says|told|quote|according)\b/;
const CTA = /\b(follow|comment|subscribe|save|share|link|try it|download|sign up)\b/;

type Feature = "opening" | "number" | "list" | "quote" | "cta" | "plain";
const SAYS: Record<Feature, RegExp> = {
  opening: /opening|hook|promise|title/i,
  number: /number|statistic|percentage/i,
  list: /there are|list|steps|order|first \/ second|elements/i,
  quote: /quot/i,
  cta: /call to action/i,
  plain: /every narration|whole sentence|leans on|core phrase|one firm line|claim/i,
};

function feature(ws: Word[], n: number, last: number): Feature {
  const text = ws.map((w) => w.word.toLowerCase()).join(" ");
  if (n === 0) return "opening";
  if (n === last && CTA.test(text)) return "cta";
  if (ws.some((w) => NUMBER.test(normWord(w.word)))) return "number";
  if (LIST.test(text)) return "list";
  if (QUOTE.test(text)) return "quote";
  return "plain";
}

export function fallbackPlan(lib: Library, scope: PackScope, style: string, words: Word[]): EditPlan {
  const info = lib.styles[style];
  if (!info) throw new Error(`unknown style ${style}`);
  const objects = new Set(info.objects.map((o) => o.id));
  const pickObject = (f: Feature): string => {
    const row = info.scriptMap.find((r) => SAYS[f].test(r.says) && objects.has(r.use)) ?? info.scriptMap.find((r) => SAYS.plain.test(r.says) && objects.has(r.use));
    if (row) return row.use;
    if (f === "cta") {
      const cta = info.objects.find((o) => /cta/.test(o.id));
      if (cta) return cta.id;
    }
    return (info.objects.find((o) => o.text) ?? info.objects[0]!).id;
  };
  const techniques = info.prefer.filter((t) => scope.techniques.has(t) && !info.deny.includes(t));

  const picks: Pick[] = [];
  const sents = sentences(words);
  sents.forEach(([a, b], n) => {
    const ws = words.slice(a, b + 1);
    const f = feature(ws, n, sents.length - 1);
    // Long sentences get two picks so the screen changes every few seconds.
    const spans: [number, number][] = b - a >= 14 ? [[a, a + Math.floor((b - a) / 2)], [a + Math.floor((b - a) / 2) + 1, b]] : [[a, b]];
    spans.forEach(([x, y], k) => {
      const text = words
        .slice(x, Math.min(y, x + 3) + 1)
        .map((w) => w.word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}%]+$/gu, ""))
        .filter(Boolean)
        .join(" ");
      picks.push({ word_i: x, end_i: y, kind: "object", id: pickObject(k === 0 ? f : "plain"), text, ref: "", why: `auto: ${k === 0 ? f : "plain"} sentence` });
    });
    if (techniques.length && n > 0 && n % 3 === 0) {
      picks.push({ word_i: a, end_i: a, kind: "technique", id: techniques[(n / 3 - 1) % techniques.length]!, text: "", ref: "", why: "auto: change of beat" });
    }
  });
  picks.sort((p, q) => p.word_i - q.word_i);
  const format = ["faceless", "talking-head", "explainer"].find((f) => scope.formats.has(f) && (f !== "faceless" || style.startsWith("faceless"))) ?? [...scope.formats][0] ?? "";
  return { style, format_id: format, hook_formula: "", picks, memory_used: [] };
}
