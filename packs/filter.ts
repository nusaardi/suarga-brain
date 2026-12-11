// The small-context baseline: what a 32k-token model gets. Instead of the whole library, a keyword filter
// keeps the job's style catalog, the techniques that style may use, and the format, reference, asset and
// hook lines that share the most words with the transcript, until the token budget is spent.
import { END_MARK } from "../src/prompt.ts";

interface Section {
  name: string;
  title: string;
  lines: string[];
}

const HEAD = /\n\n=== ([A-Z]+) \((\d+) items\): (.*) ===\n/g;

export function splitPack(text: string): { preamble: string; sections: Section[] } {
  const heads = [...text.matchAll(HEAD)];
  const preamble = text.slice(0, heads[0]?.index ?? text.length);
  const sections = heads.map((m, i) => {
    const start = m.index! + m[0].length;
    const next = heads[i + 1]?.index ?? text.indexOf("\n\n=== END OF LIBRARY", start);
    const body = text.slice(start, next < 0 ? undefined : next);
    return { name: m[1]!.toLowerCase(), title: m[3]!, lines: body.split("\n").filter(Boolean) };
  });
  return { preamble, sections };
}

const STOP = new Set(
  "about after again also always because before being could does doing every first from have here into just like make more most much never nothing only other over really same should since some such than that their them then there these they thing things this those through very what when where which while will with would your yours".split(" "),
);

export function keywords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 4 && !STOP.has(w)),
  );
}

const score = (line: string, kw: Set<string>) => {
  let n = 0;
  for (const w of new Set(line.toLowerCase().split(/[^a-z0-9]+/))) if (kw.has(w)) n++;
  return n;
};

/** Best-scoring lines first (ties keep library order), as many as fit in `chars`. Zero-score lines are skipped. */
function pick(lines: string[], kw: Set<string>, chars: number, pinned: (l: string) => boolean = () => false): string[] {
  const out = lines.filter(pinned);
  let used = out.reduce((n, l) => n + l.length + 1, 0);
  const ranked = lines.map((l, i) => ({ l, i, s: score(l, kw) })).filter((x) => x.s > 0 && !pinned(x.l));
  ranked.sort((a, b) => b.s - a.s || a.i - b.i);
  for (const x of ranked) {
    if (used + x.l.length + 1 > chars) continue;
    out.push(x.l);
    used += x.l.length + 1;
  }
  return out;
}

export interface FilterOptions {
  style: string;
  /** Text the keywords come from (the transcript). */
  query: string;
  /** Library budget in tokens. */
  tokens: number;
  /** Characters per token for this JSON-heavy text (measured ~2.95 on pack S). */
  cpt?: number;
  /** Technique ids the style must not use; they are left out. */
  deny?: string[];
  /** Format ids always kept (the face type's base format, so a plan always has a valid format_id). */
  formats?: string[];
}

/** Share of the budget left after catalog + techniques, per section. */
const SHARE: Record<string, number> = { formats: 0.25, references: 0.35, assets: 0.2, hooks: 0.2 };

export function filterPack(full: string, o: FilterOptions): string {
  const { preamble, sections } = splitPack(full);
  const kw = keywords(o.query);
  const deny = new Set(o.deny ?? []);
  const budget = Math.floor(o.tokens * (o.cpt ?? 2.95));
  const kept = new Map<string, string[]>();
  for (const s of sections) {
    if (s.name === "catalogs") kept.set(s.name, s.lines.filter((l) => l.startsWith(`{"style":"${o.style}"`)));
    if (s.name === "techniques") kept.set(s.name, s.lines.filter((l) => !deny.has(/^\{"id":"([^"]+)"/.exec(l)?.[1] ?? "")));
  }
  const fixed = [...kept.values()].flat().reduce((n, l) => n + l.length + 1, 0);
  const rest = Math.max(0, budget - preamble.length - fixed - 2000);
  const pinFormats = new Set(o.formats ?? []);
  const pinned = (name: string) => (l: string) => name === "formats" && pinFormats.has(/^\{"kind":"format","id":"([^"]+)"/.exec(l)?.[1] ?? "");
  for (const s of sections) if (SHARE[s.name]) kept.set(s.name, pick(s.lines, kw, Math.floor(rest * SHARE[s.name]!), pinned(s.name)));
  const blocks = sections
    .filter((s) => kept.get(s.name)?.length)
    .map((s) => `\n\n=== ${s.name.toUpperCase()} (${kept.get(s.name)!.length} items): ${s.title} (filtered to this job) ===\n${kept.get(s.name)!.join("\n")}`);
  return preamble + blocks.join("") + END_MARK;
}
