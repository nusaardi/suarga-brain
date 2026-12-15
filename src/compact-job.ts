// The prompt a small local model gets in compact mode, shared by the distiller (training data) and the
// local eval harness (the same bytes at test time):
//   system = COMPACT_SYSTEM (fixed; the T1 compact format without r: and mem lines)
//   user   = === CATALOG === (this style's ids)  === CLIENT RULES ===  === JOB === (transcript)
// The catalog comes first and is the same for every job of a style, so a local server can reuse its prefix.
// No library text, no reference cards and no workspace history: the client's history is reduced to its
// standing rules (src/rules/), and the catalog to the ids the grammar allows.
import type { EditPlan, Pick } from "./contracts/t1-plan.ts";
import { styleIds } from "./grammar.ts";
import type { Library } from "./library.ts";
import type { Message } from "./model.ts";
import { ruleLine, type ClientRule } from "./rules/types.ts";
import type { PackScope } from "./scope.ts";
import { sentences, type Word } from "./transcript.ts";

export interface StyleCatalog {
  style: string;
  /** Objects the style may use (rejected ones left out), with a short use note when the catalog has one. */
  objects: { id: string; use: string }[];
  /** Techniques the style allows, the style's preferred ones first. */
  techniques: string[];
  formats: string[];
  hookFormulas: string[];
}

/** Longest use note per object in the catalog block (a small model needs the hint, not the essay). */
const USE_CHARS = 70;

export function styleCatalog(lib: Library, style: string, scope: PackScope): StyleCatalog {
  const ids = styleIds(lib, style, scope, { refs: false });
  const info = lib.styles[style]!;
  const use = new Map(info.objects.map((o) => [o.id, oneLine(o.use ?? "")]));
  const prefer = info.prefer.filter((t) => ids.techniques.includes(t));
  return {
    style,
    objects: ids.objects.map((id) => ({ id, use: clip(use.get(id) ?? "", USE_CHARS) })),
    techniques: [...prefer, ...ids.techniques.filter((t) => !prefer.includes(t))],
    formats: ids.formats,
    hookFormulas: ids.hookFormulas,
  };
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const clip = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1).replace(/\s+\S*$/, "") + "…");

export function catalogText(c: StyleCatalog): string {
  return [
    `style ${c.style}`,
    "objects (o):",
    ...c.objects.map((o) => (o.use ? `${o.id} - ${o.use}` : o.id)),
    `techniques (t): ${c.techniques.join(" ")}`,
    `formats: ${c.formats.join(" ")}`,
    `hooks: ${c.hookFormulas.join(" ") || "none"}`,
  ].join("\n");
}

export function rulesText(rules: readonly ClientRule[]): string {
  return rules.length ? rules.map((r) => `- ${ruleLine(r)}`).join("\n") : "none";
}

/** Transcript, one sentence per line, times to 0.1 s: "s1 0.2-3.6 0:There 1:are 2:three". */
export function compactTranscript(words: readonly Word[]): string {
  return sentences([...words])
    .map(([a, b], n) => `s${n + 1} ${words[a]!.start.toFixed(1)}-${words[b]!.end.toFixed(1)} ${words.slice(a, b + 1).map((w, k) => `${a + k}:${w.word}`).join(" ")}`)
    .join("\n");
}

/**
 * The system message: T1 compact (contracts/t1-compact.ts) for a model that sees no library, no reference
 * cards and no history, so the r: and mem parts of that format are left out.
 */
export const COMPACT_SYSTEM = `
You are planning the edit of one short vertical video. The CATALOG lists the ids this style may use, the CLIENT
RULES are the client's standing direction (every plan keeps all of them) and the JOB gives the transcript, every
word with its index. Code will cut and render; you only choose what goes where.

Answer in lines, nothing else:
style <the JOB's style>
format <a formats id from the CATALOG that fits this script>
hook <a hooks id the opening uses>      (leave the line out when none fits)
then one line per pick, in time order:
<word_i>-<end_i> o <object id> "<on-screen words>"
<word_i>-<end_i> t <technique id>
- word_i..end_i are the spoken words the pick covers; write one number when it is one word.
- o = an object from the CATALOG objects; t = a technique from the CATALOG techniques.
- On-screen words are copied from what is said in that span (at most 5, numbers exactly as spoken).
  Leave the quotes out when the object shows no words. Never add words nobody says.
Aim for one pick every 2-4 seconds of speech; do not stack two text objects on the same words.
`.trim();

export interface CompactJob {
  style: string;
  words: readonly Word[];
  notes?: string;
}

export function compactMessages(o: { job: CompactJob; rules: readonly ClientRule[]; catalog: StyleCatalog }): Message[] {
  const user = [
    `=== CATALOG ===\n${catalogText(o.catalog)}`,
    `=== CLIENT RULES ===\n${rulesText(o.rules)}`,
    `=== JOB ===\nstyle ${o.job.style}${o.job.notes ? `\nnotes ${oneLine(o.job.notes)}` : ""}\n${compactTranscript(o.job.words)}`,
  ].join("\n\n");
  return [
    { role: "system", content: COMPACT_SYSTEM },
    { role: "user", content: user + "\n" },
  ];
}

/**
 * The plan as a compact-mode answer: no why, no refs, no mem lines, and on-screen text the grammar can write.
 * The GBNF text rule forbids `"`, `\` and line breaks, so double quotes become single quotes, backslashes and
 * line breaks become spaces, and text is cut to 60 characters at a word boundary. `normalized` counts the
 * picks whose text changed.
 */
export function compactTarget(plan: EditPlan): { plan: EditPlan; normalized: number } {
  let normalized = 0;
  const picks: Pick[] = plan.picks.map((p) => {
    const raw = p.text ?? "";
    let text = raw.replace(/["“”]/g, "'").replace(/[\\\n\r\t]+/g, " ").replace(/\s+/g, " ").trim();
    if (text.length > 60) text = text.slice(0, 61).replace(/\s+\S*$/, "").slice(0, 60).trim();
    if (/["“”\\\r\n\t]/.test(raw) || raw.trim().length > 60) normalized++;
    return { word_i: p.word_i, end_i: p.end_i, kind: p.kind, id: p.id, text, ref: "" };
  });
  return { plan: { style: plan.style, format_id: plan.format_id, hook_formula: plan.hook_formula, picks, memory_used: [] }, normalized };
}
