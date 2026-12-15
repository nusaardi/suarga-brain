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
