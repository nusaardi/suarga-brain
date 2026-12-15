// The prompt for a small local model writing t1-compact. A 4B model cannot read a 200k library, so it gets a
// short catalog of one style instead: only the ids its grammar allows (src/grammar.ts), each with a few
// words of use, plus the client rules as explicit lines. The same builder makes the distilled training data
// (scripts/distill.ts) and the eval prompt (planEdit in compact mode), so the model is tested on the prompt
// it was trained on.
import { T1_COMPACT_INSTRUCTIONS } from "./contracts/t1-compact.ts";
import { styleIds, type StyleIds } from "./grammar.ts";
import type { EditPlan, Pick } from "./contracts/t1-plan.ts";
import type { Library } from "./library.ts";
import type { Message } from "./model.ts";
import { buildMessages, fitPack, packText } from "./prompt.ts";
import { renderRules, type ClientRule } from "./rules/extract.ts";
import { packScope, sectionLines, type PackScope } from "./scope.ts";

/** The library scope compact plans are checked against: the production 200k cut of pack L. */
export function compactLibrary(): string {
  return fitPack(packText("L"), 195_000, 3.3);
}

const short = (s: unknown, n: number) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};

const parse = (l: string): Record<string, unknown> | null => {
  try {
    return JSON.parse(l) as Record<string, unknown>;
  } catch {
    return null;
  }
};

export interface CompactCatalog {
  ids: StyleIds;
  text: string;
}

/**
 * One style's catalog for a compact prompt: the grammar's ids (no references) with short descriptions from
 * the pack. `pack` is the library text the plan will be checked against.
 */
export function compactCatalog(lib: Library, style: string, pack: string, scope: PackScope = packScope(pack)): CompactCatalog {
  const ids = styleIds(lib, style, scope, { refs: false });
  const info = lib.styles[style]!;
  const catalog = sectionLines(pack, "catalogs").map(parse).find((c) => c?.style === style);
  const techLines = new Map(sectionLines(pack, "techniques").map(parse).filter((t) => t?.id).map((t) => [String(t!.id), t!]));
  const formatLines = new Map(sectionLines(pack, "formats").map(parse).filter((f) => f?.id).map((f) => [`${f!.kind}:${f!.id}`, f!]));
  const objects = new Map(info.objects.map((o) => [o.id, o]));
  const lines = [
    `STYLE ${style}${catalog?.character ? `: ${short(catalog.character, 160)}` : ""}`,
    "",
    "OBJECTS (o <id>; [text] = shows on-screen words)",
    ...ids.objects.map((id) => {
      const o = objects.get(id);
      return `${id}${o?.text ? " [text]" : ""}: ${short(o?.use, 90)}`;
    }),
  ];
  if (ids.techniques.length)
    lines.push("", "TECHNIQUES (t <id>)", ...ids.techniques.map((id) => {
      const t = techLines.get(id);
      return `${id}: ${short(t?.use_when ?? t?.name ?? "", 80)}`;
    }));
  if (info.scriptMap.length) {
    const allowed = new Set(ids.objects);
    const rows = info.scriptMap.filter((r) => allowed.has(r.use));
    if (rows.length) lines.push("", "WHEN THE SCRIPT SAYS -> USE", ...rows.map((r) => `${short(r.says, 80)} -> ${r.use}`));
  }
  lines.push("", "FORMATS", ...ids.formats.map((id) => `${id}: ${short(formatLines.get(`format:${id}`)?.nama, 40)}`));
  if (ids.hookFormulas.length) lines.push("", "HOOK FORMULAS", ...ids.hookFormulas.map((id) => `${id}: ${short(formatLines.get(`hook-formula:${id}`)?.rumus, 80)}`));
  return { ids, text: lines.join("\n") };
}

/** Text a compact line can carry: `"` becomes `'`, `\` becomes `/`, whitespace collapsed, at most `max` chars (whole words). */
export function compactText(s: string, max: number): string {
  let t = s.replace(/"/g, "'").replace(/\\/g, "/").replace(/\s+/g, " ").trim();
  if (t.length > max) t = t.slice(0, max + 1).replace(/\s+\S*$/, "").slice(0, max).trim();
  return t;
}

/**
 * A plan made writable under the grammar: texts and memory lines cleaned (compactText), "why" and refs
 * dropped, picks whose id the grammar leaves out (no render template, not in the pack) dropped, at most
 * `maxPicks` picks. `dropped` names what was removed so callers can count it.
 */
export function grammarSafe(plan: EditPlan, ids: StyleIds, maxPicks = 80): { plan: EditPlan; dropped: string[] } {
  const allowed = { object: new Set(ids.objects), technique: new Set(ids.techniques) };
  const dropped: string[] = [];
  const picks: Pick[] = [];
  for (const p of plan.picks) {
    if (!allowed[p.kind].has(p.id)) {
      dropped.push(`${p.kind} ${p.id}`);
      continue;
    }
    if (picks.length >= maxPicks) {
      dropped.push("pick over the limit");
      continue;
    }
    picks.push({ word_i: p.word_i, end_i: p.end_i, kind: p.kind, id: p.id, text: compactText(p.text, 60), ref: "" });
  }
  const memory_used = (plan.memory_used ?? []).map((m) => compactText(m, 120)).filter(Boolean).slice(0, 20);
  const hook_formula = ids.hookFormulas.includes(plan.hook_formula) ? plan.hook_formula : "";
  return { plan: { style: plan.style, format_id: plan.format_id, hook_formula, picks, memory_used }, dropped };
}

/** The client rules as a memory block ("" when there are none). */
export function rulesMemory(rules: ClientRule[]): string {
  return rules.length ? `Client rules (binding on every video; write each one you applied as a mem line):\n${renderRules(rules)}` : "";
}

/** Messages for one compact plan: the style catalog as the (cacheable) system prefix, then rules, task and job. */
export function compactMessages(o: { catalog: string; rules?: ClientRule[]; memory?: string; job: string }): Message[] {
  const memory = [o.memory?.trim(), rulesMemory(o.rules ?? [])].filter(Boolean).join("\n\n");
  return buildMessages({ library: o.catalog, memory, instructions: T1_COMPACT_INSTRUCTIONS, job: o.job });
}
