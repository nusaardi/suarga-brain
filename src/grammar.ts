// Constrained decoding for a local model: per style, the only ids it may write are the ones the checker
// accepts for that style and pack and the renderer can draw (src/renderable.ts). Two forms from one id list:
//   - GBNF (llama.cpp grammar) for the t1-compact line format;
//   - a T1 JSON schema whose ids are enums, for servers that take `response_format: json_schema`.
// The checker still runs afterwards (spans, spoken text and overlaps are not grammar questions).
import { T1_SCHEMA, type Pick } from "./contracts/t1-plan.ts";
import type { Library } from "./library.ts";
import { renderable } from "./renderable.ts";
import type { JsonSchema } from "./schema.ts";
import type { PackScope } from "./scope.ts";

export interface StyleIds {
  style: string;
  objects: string[];
  techniques: string[];
  formats: string[];
  hookFormulas: string[];
  refs: string[];
}

/**
 * The ids `checkPlan` accepts for this style and pack, sorted so the grammar is stable. Objects the renderer
 * has no template for are left out unless `allObjects` is set; `refs: false` leaves out reference ids.
 */
export function styleIds(lib: Library, style: string, scope: PackScope, opts: { refs?: boolean; allObjects?: boolean } = {}): StyleIds {
  const info = lib.styles[style];
  if (!info) throw new Error(`style "${style}" is not in the library`);
  const rejected = new Set(info.rejected);
  const deny = new Set(info.deny);
  const sort = (xs: Iterable<string>) => [...new Set(xs)].sort();
  return {
    style,
    objects: sort(info.objects.map((o) => o.id).filter((id) => !rejected.has(id) && (opts.allObjects || renderable(style, id)))),
    techniques: sort(lib.techniques.map((t) => t.id).filter((id) => scope.techniques.has(id) && !deny.has(id))),
    formats: sort(scope.formats),
    hookFormulas: sort(scope.hookFormulas),
    refs: opts.refs === false ? [] : sort(scope.refs),
  };
}

const lit = (s: string) => JSON.stringify(s);
const alt = (xs: string[]) => xs.map(lit).join(" | ");
const SAFE = /^[^\s"#\\]+$/;

/** GBNF for t1-compact output in this style. */
export function compactGrammar(ids: StyleIds, maxPicks = 80): string {
  for (const id of [...ids.objects, ...ids.techniques, ...ids.refs, ...ids.formats, ...ids.hookFormulas])
    if (!SAFE.test(id)) throw new Error(`id ${JSON.stringify(id)} cannot appear in a compact line`);
  if (!ids.objects.length) throw new Error(`style "${ids.style}" has no objects`);
  if (!ids.formats.length) throw new Error("the pack has no formats");
  const rules = [
    `root ::= ${lit(`style ${ids.style}\n`)} format${ids.hookFormulas.length ? " hook?" : ""} mem{0,20} pick{1,${maxPicks}}`,
    `format ::= "format " fmt "\\n"`,
    `fmt ::= ${alt(ids.formats)}`,
    ...(ids.hookFormulas.length ? [`hook ::= "hook " hk "\\n"`, `hk ::= ${alt(ids.hookFormulas)}`] : []),
    `mem ::= "mem " [^\\n]{1,120} "\\n"`,
    `pick ::= range " " (obj${ids.techniques.length ? " | tech" : ""}) "\\n"`,
    `range ::= num ("-" num)?`,
    `num ::= [0-9] | [1-9] [0-9]{1,4}`,
    `obj ::= "o " objid text?${ids.refs.length ? " ref?" : ""}`,
    `objid ::= ${alt(ids.objects)}`,
    ...(ids.techniques.length ? [`tech ::= "t " techid text?${ids.refs.length ? " ref?" : ""}`, `techid ::= ${alt(ids.techniques)}`] : []),
    `text ::= " \\"" [^"\\\\\\n]{1,60} "\\""`,
    ...(ids.refs.length ? [`ref ::= " r:" refid`, `refid ::= ${alt(ids.refs)}`] : []),
  ];
  return rules.join("\n") + "\n";
}

/** The T1 schema with this style's ids as enums (the shape and bounds of T1 are unchanged). */
export function enumSchema(ids: StyleIds): JsonSchema {
  const s = structuredClone(T1_SCHEMA) as JsonSchema & { properties: Record<string, JsonSchema> };
  s.properties.style = { type: "string", enum: [ids.style] };
  s.properties.format_id = { ...s.properties.format_id!, enum: ids.formats };
  s.properties.hook_formula = { ...s.properties.hook_formula!, enum: ["", ...ids.hookFormulas] };
  const item = s.properties.picks!.items!;
  item.properties!.id = { ...item.properties!.id!, enum: [...ids.objects, ...ids.techniques] };
  item.properties!.ref = { ...item.properties!.ref!, enum: ["", ...ids.refs] };
  return s;
}

/**
 * Lines of compact text the grammar for these ids would not produce (same order and bounds as
 * compactGrammar), for checking training data without a GBNF engine. Empty = the grammar accepts it.
 */
export function compactLineErrors(text: string, ids: StyleIds, maxPicks = 80): string[] {
  const errors: string[] = [];
  if (!text.endsWith("\n")) errors.push("text does not end with a newline");
  const lines = text.split("\n").slice(0, -1);
  const sets = { o: new Set(ids.objects), t: new Set(ids.techniques), r: new Set(ids.refs) };
  const at = (k: number) => `line ${k + 1}`;
  let k = 0;
  if (lines[k] !== `style ${ids.style}`) errors.push(`${at(k)}: expected "style ${ids.style}"`);
  k++;
  const fmt = /^format (.+)$/.exec(lines[k] ?? "");
  if (!fmt || !ids.formats.includes(fmt[1]!)) errors.push(`${at(k)}: expected a format id`);
  k++;
  const hook = /^hook (.+)$/.exec(lines[k] ?? "");
  if (hook) {
    if (!ids.hookFormulas.includes(hook[1]!)) errors.push(`${at(k)}: "${hook[1]}" is not a hook formula id`);
    k++;
  }
  let mems = 0;
  while (k < lines.length && lines[k]!.startsWith("mem ")) {
    if (lines[k]!.length - 4 > 120 || lines[k]!.length === 4) errors.push(`${at(k)}: mem must be 1-120 characters`);
    mems++;
    k++;
  }
  if (mems > 20) errors.push(`${mems} mem lines (at most 20)`);
  const PICK = /^(0|[1-9]\d{0,4})(?:-(0|[1-9]\d{0,4}))? ([ot]) ([^\s"]+)(?: "([^"\\\n]{1,60})")?(?: r:(\S+))?$/;
  const picks = lines.length - k;
  if (picks < 1 || picks > maxPicks) errors.push(`${picks} pick lines (1-${maxPicks})`);
  for (; k < lines.length; k++) {
    const m = PICK.exec(lines[k]!);
    if (!m) {
      errors.push(`${at(k)}: not a grammar pick line: ${lines[k]!.slice(0, 80)}`);
      continue;
    }
    if (!sets[m[3] as "o" | "t"].has(m[4]!)) errors.push(`${at(k)}: ${m[3]} ${m[4]} is not allowed`);
    if (m[6] !== undefined && !sets.r.has(m[6])) errors.push(`${at(k)}: ref ${m[6]} is not allowed`);
  }
  return errors;
}

/** Ids a plan uses that the grammar for these ids would not let a model write (for tests and reports). */
export function outsideGrammar(picks: Pick[], ids: StyleIds): string[] {
  const obj = new Set(ids.objects);
  const tech = new Set(ids.techniques);
  const refs = new Set(ids.refs);
  const out: string[] = [];
  for (const p of picks) {
    if (p.kind === "object" ? !obj.has(p.id) : !tech.has(p.id)) out.push(`${p.kind} ${p.id}`);
    if (p.ref && !refs.has(p.ref)) out.push(`ref ${p.ref}`);
  }
  return out;
}
