// The plan checker. A plan passes only if every id exists in the catalog AND in the pack the model was
// given, and every on-screen word was actually spoken near where it appears. Errors make the planner
// retry (then fall back); warnings are reported but do not block.
import type { EditPlan } from "./contracts/t1-plan.ts";
import type { Library } from "./library.ts";
import type { PackScope } from "./scope.ts";
import { normWord, type Word } from "./transcript.ts";

export interface CheckContext {
  lib: Library;
  scope: PackScope;
  words: Word[];
  style: string;
}

export interface PlanStats {
  picks: number;
  objectsValid: number;
  techniquesValid: number;
  distinctObjects: number;
  distinctTechniques: number;
  refsGiven: number;
  refsValid: number;
}

export interface CheckResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  stats: PlanStats;
}

const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];

/** A spoken word and its digit/word twin ("three" <-> "3"), so "3 steps" is allowed when "three steps" is said. */
function forms(w: string): string[] {
  const n = normWord(w);
  const i = NUMBER_WORDS.indexOf(n);
  if (i >= 0) return [n, String(i)];
  if (/^\d+$/.test(n) && Number(n) <= 20) return [n, NUMBER_WORDS[Number(n)]!];
  return [n];
}

/** Words of `text` that are not spoken within `slack` words of the span. */
export function unspokenWords(text: string, words: Word[], from: number, to: number, slack = 3): string[] {
  const spoken = new Set<string>();
  for (let i = Math.max(0, from - slack); i <= Math.min(words.length - 1, to + slack); i++) for (const f of forms(words[i]!.word)) spoken.add(f);
  const out: string[] = [];
  for (const raw of text.split(/[\s/]+/)) {
    const n = normWord(raw);
    if (!n) continue;
    // Also accept the singular stem ("steps" on screen when "step" is said nearby, "AI's" for "AI").
    if (spoken.has(n) || spoken.has(n.replace(/s$/, ""))) continue;
    out.push(raw);
  }
  return out;
}

export function objectIds(lib: Library, style: string): Set<string> {
  return new Set(lib.styles[style]?.objects.map((o) => o.id) ?? []);
}

export function checkPlan(plan: EditPlan, ctx: CheckContext): CheckResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const { lib, scope, words, style } = ctx;
  const info = lib.styles[style];
  const objects = objectIds(lib, style);
  const rejected = new Set(info?.rejected ?? []);
  const deny = new Set(info?.deny ?? []);
  const techniques = new Set(lib.techniques.map((t) => t.id));
  const stats: PlanStats = { picks: plan.picks?.length ?? 0, objectsValid: 0, techniquesValid: 0, distinctObjects: 0, distinctTechniques: 0, refsGiven: 0, refsValid: 0 };
  const okObjects = new Set<string>();
  const okTechniques = new Set<string>();

  if (plan.style !== style) errors.push(`style "${plan.style}" is not the job's style "${style}"`);
  if (!info || !scope.styles.has(style)) errors.push(`style "${style}" is not in the pack`);
  if (!scope.formats.has(plan.format_id)) errors.push(`format_id "${plan.format_id}" is not in the pack's FORMATS`);
  if (plan.hook_formula && !scope.hookFormulas.has(plan.hook_formula)) errors.push(`hook_formula "${plan.hook_formula}" is not in the pack's hook formulas`);
  if (!plan.picks?.length) errors.push("plan has no picks");

  let lastStart = -1;
  const textSpans: [number, number, number][] = [];
  (plan.picks ?? []).forEach((p, n) => {
    const at = `pick ${n + 1} (${p.kind} ${p.id})`;
    if (!Number.isInteger(p.word_i) || p.word_i < 0 || p.word_i >= words.length) {
      errors.push(`${at}: word_i ${p.word_i} is outside the transcript (0-${words.length - 1})`);
      return;
    }
    if (!Number.isInteger(p.end_i) || p.end_i < p.word_i || p.end_i >= words.length) errors.push(`${at}: end_i ${p.end_i} must be between word_i and ${words.length - 1}`);
    if (p.word_i < lastStart) warnings.push(`${at}: out of time order`);
    lastStart = p.word_i;

    if (p.kind === "object") {
      if (rejected.has(p.id)) errors.push(`${at}: "${p.id}" is a rejected object for ${style}`);
      else if (!objects.has(p.id)) errors.push(`${at}: "${p.id}" is not an object in the ${style} catalog`);
      else {
        stats.objectsValid++;
        okObjects.add(p.id);
      }
    } else if (p.kind === "technique") {
      if (!techniques.has(p.id)) errors.push(`${at}: "${p.id}" is not a technique id`);
      else if (!scope.techniques.has(p.id)) errors.push(`${at}: "${p.id}" is not in the pack's TECHNIQUES`);
      else if (deny.has(p.id)) errors.push(`${at}: "${p.id}" is denied for ${style}`);
      else {
        stats.techniquesValid++;
        okTechniques.add(p.id);
      }
    } else errors.push(`${at}: kind must be "object" or "technique"`);

    if (p.ref) {
      stats.refsGiven++;
      if (!scope.refs.has(p.ref)) errors.push(`${at}: ref "${p.ref}" is not a reference card in the pack`);
      else stats.refsValid++;
    }

    if (p.text) {
      const end = Math.min(Math.max(p.end_i, p.word_i), words.length - 1);
      const bad = unspokenWords(p.text, words, p.word_i, end);
      if (bad.length) errors.push(`${at}: on-screen words not spoken here: ${bad.map((b) => `"${b}"`).join(", ")}`);
      if (p.text.split(/\s+/).length > 6) warnings.push(`${at}: ${p.text.split(/\s+/).length} on-screen words (aim for 5 or fewer)`);
      if (p.kind === "object") textSpans.push([p.word_i, end, n + 1]);
    }
  });

  // Two text objects over the same words read as clutter in every style.
  textSpans.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < textSpans.length; i++) if (textSpans[i]![0] < textSpans[i - 1]![1]) warnings.push(`picks ${textSpans[i - 1]![2]} and ${textSpans[i]![2]}: text objects overlap`);

  const seconds = words.length ? words[words.length - 1]!.end : 0;
  if (seconds > 0 && stats.picks > 0 && seconds / stats.picks > 8) warnings.push(`sparse: one pick per ${(seconds / stats.picks).toFixed(1)} s`);

  stats.distinctObjects = okObjects.size;
  stats.distinctTechniques = okTechniques.size;
  return { ok: errors.length === 0, errors: errors.slice(0, 40), warnings: warnings.slice(0, 40), stats };
}
