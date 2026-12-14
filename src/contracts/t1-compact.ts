// T1 compact: the same edit plan as T1, written as lines instead of JSON, for a small local model.
// A 4B model spends most of its output on JSON keys and quotes; one line per pick keeps the decision and
// drops the punctuation. `parseCompact(serializeCompact(plan))` gives back the plan (minus "why" when the
// writer leaves it out), so the checker, the fallback and the compiler stay the same for every model.
//
//   style kallaway
//   format talking-head
//   hook q-number
//   mem keep captions short
//   0-6 o pita-judul "Three mistakes killing your hooks"
//   7-13 o daftar "start with your name" r:c03-03
//   20 t slow-push-in
//
// Pick line: <word_i>[-<end_i>] <o|t> <id> ["<text>"] [r:<ref>] [# <why>]
// The range is one number when the pick covers one word. Text is a JSON string, so quotes survive.
import type { EditPlan, Pick } from "./t1-plan.ts";

export interface CompactOptions {
  /** Keep each pick's "why" after "#" (default false: distilled models do not write it). */
  why?: boolean;
}

const ID = /^[^\s"#]+$/;
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

export function serializeCompact(plan: EditPlan, opts: CompactOptions = {}): string {
  const out: string[] = [`style ${plan.style}`];
  if (plan.format_id) out.push(`format ${oneLine(plan.format_id)}`);
  if (plan.hook_formula) out.push(`hook ${oneLine(plan.hook_formula)}`);
  for (const m of plan.memory_used ?? []) if (oneLine(m)) out.push(`mem ${oneLine(m)}`);
  for (const p of plan.picks) {
    if (!ID.test(p.id)) throw new Error(`id ${JSON.stringify(p.id)} cannot be written compactly`);
    if (p.ref && !ID.test(p.ref)) throw new Error(`ref ${JSON.stringify(p.ref)} cannot be written compactly`);
    let line = `${p.end_i === p.word_i ? p.word_i : `${p.word_i}-${p.end_i}`} ${p.kind === "technique" ? "t" : "o"} ${p.id}`;
    if (p.text) line += ` ${JSON.stringify(p.text)}`;
    if (p.ref) line += ` r:${p.ref}`;
    if (opts.why && p.why && oneLine(p.why)) line += ` # ${oneLine(p.why)}`;
    out.push(line);
  }
  return out.join("\n") + "\n";
}

export interface CompactParse {
  plan: EditPlan;
  /** Lines that could not be read; the plan keeps every line that could. */
  errors: string[];
}

const PICK = /^(\d+)(?:-(\d+))?\s+(o|t|object|technique)\s+([^\s"#]+)(?:\s+("(?:[^"\\]|\\.)*"))?(?:\s+r:([^\s"#]+))?(?:\s+#\s?(.*))?$/;

/** Read compact text back into an EditPlan. Tolerates a code fence, CRLF, blank lines and stray spaces. */
export function parseCompact(text: string): CompactParse {
  const plan: EditPlan = { style: "", format_id: "", hook_formula: "", picks: [], memory_used: [] };
  const errors: string[] = [];
  const lines = text.replace(/\r/g, "").split("\n");
  lines.forEach((raw, n) => {
    const line = raw.trim();
    if (!line || line.startsWith("```")) return;
    const at = `line ${n + 1}`;
    const head = /^(style|format|hook|mem)(?:\s+(.*))?$/.exec(line);
    if (head) {
      const v = (head[2] ?? "").trim();
      if (head[1] === "style") plan.style = v;
      else if (head[1] === "format") plan.format_id = v;
      else if (head[1] === "hook") plan.hook_formula = v;
      else if (v) plan.memory_used.push(v);
      return;
    }
    const m = PICK.exec(line);
    if (!m) {
      errors.push(`${at}: not a pick line: ${line.slice(0, 80)}`);
      return;
    }
    let text = "";
    if (m[5]) {
      try {
        text = JSON.parse(m[5]) as string;
      } catch {
        errors.push(`${at}: text is not a valid quoted string`);
        return;
      }
    }
    const word_i = Number(m[1]);
    const pick: Pick = {
      word_i,
      end_i: m[2] === undefined ? word_i : Number(m[2]),
      kind: m[3]!.startsWith("t") ? "technique" : "object",
      id: m[4]!,
      text,
      ref: m[6] ?? "",
    };
    if (m[7] !== undefined) pick.why = m[7].trim();
    plan.picks.push(pick);
  });
  if (!plan.style) errors.push("missing the style line");
  if (!plan.picks.length) errors.push("no pick lines");
  return { plan, errors };
}

export const T1_COMPACT_INSTRUCTIONS = `
You are planning the edit of one short vertical video. The JOB gives the style, the transcript (every word
with its index) and any notes. Code will cut and render; you only choose what goes where.

Answer in lines, nothing else:
style <the JOB's style>
format <FORMATS id that fits this script>
hook <hook formula id the opening uses>      (leave the line out when none fits)
mem <workspace-memory rule you applied>       (one line per rule; none when there is no memory)
then one line per pick, in time order:
<word_i>-<end_i> o <object id> "<on-screen words>" r:<reference id>
<word_i>-<end_i> t <technique id>
- word_i..end_i are the spoken words the pick covers; write one number when it is one word.
- o = an object from the style's CATALOG (never a rejected one); t = a technique the style allows.
- On-screen words are copied from what is said in that span (at most 5, numbers exactly as spoken).
  Leave the quotes out when the object shows no words. Never add words nobody says.
- r:<id> only when a reference card shows this move.
Workspace memory is the client's standing direction and overrides the style's defaults.
Aim for one pick every 2-4 seconds of speech; do not stack two text objects on the same words.
`.trim();
