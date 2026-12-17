// The plan checker. A plan passes only if every id exists in the catalog AND in the pack the model was
// given, and every on-screen word was actually spoken near where it appears. Errors make the planner
// retry (then fall back); warnings are reported but do not block.
import { LANES, PICTURE_SOURCES, SOUND_KINDS, type EditPlan } from "./contracts/t1-plan.ts";
import { MICRO_MOVES, movesFor } from "./micro.ts";
import type { Library } from "./library.ts";
import type { PackScope } from "./scope.ts";
import { normWord, type Word } from "./transcript.ts";

export interface CheckContext {
  lib: Library;
  scope: PackScope;
  words: Word[];
  style: string;
  /** Music track ids the job offers (layered contract); a plan may only pick one of these. */
  music?: readonly string[];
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
  /** Valid picks per new lane; present only when the plan uses the camera, cut, picture or sound lane. */
  lanes?: { camera: number; cuts: number; pictures: number; sounds: number };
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
  const lanes = { camera: 0, cuts: 0, pictures: 0, sounds: 0 };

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

    // Lane rules apply only when a lane is written: single-lane plans are checked exactly as before.
    const laneRaw = (p as { lane?: string }).lane;
    if (laneRaw !== undefined && laneRaw !== "" && !(LANES as readonly string[]).includes(laneRaw)) {
      errors.push(`${at}: lane "${laneRaw}" must be one of ${LANES.join(", ")}`);
      return;
    }
    const lane = laneRaw || "graphic";
    if (lane === "picture") {
      const ask = (p.ask ?? "").trim();
      const count = ask ? ask.split(/\s+/).length : 0;
      if (count < 1 || count > 4) errors.push(`${at}: a picture pick needs "ask": 1 to 4 words naming the thing to show`);
      else {
        const end = Math.min(Math.max(Number.isInteger(p.end_i) ? p.end_i : p.word_i, p.word_i), words.length - 1);
        const bad = unspokenWords(ask, words, p.word_i, end, 8);
        if (bad.length) errors.push(`${at}: picture ask words not spoken here: ${bad.map((b) => `"${b}"`).join(", ")}`);
      }
      if (p.from && !(PICTURE_SOURCES as readonly string[]).includes(p.from)) errors.push(`${at}: from "${p.from}" must be one of ${PICTURE_SOURCES.join(", ")}`);
      lanes.pictures++;
      return;
    }
    if (lane === "sound") {
      if (!(SOUND_KINDS as readonly string[]).includes(p.id)) errors.push(`${at}: sound "${p.id}" must be one of ${SOUND_KINDS.join(", ")}`);
      else lanes.sounds++;
      return;
    }
    if (lane === "camera" || lane === "cut") {
      const allowed = movesFor(style, lane);
      if (p.kind !== "technique" || !allowed.includes(p.id))
        errors.push(`${at}: "${p.id}" is not a ${lane} technique for ${style}${allowed.length ? ` (use one of ${allowed.join(", ")})` : ` (${style} has none)`}`);
      else {
        stats.techniquesValid++;
        okTechniques.add(p.id);
        if (lane === "camera") lanes.camera++;
        else lanes.cuts++;
      }
      if (p.ref) {
        stats.refsGiven++;
        if (!scope.refs.has(p.ref)) errors.push(`${at}: ref "${p.ref}" is not a reference card in the pack`);
        else stats.refsValid++;
      }
      return;
    }

    if (p.kind === "object") {
      if (rejected.has(p.id)) errors.push(`${at}: "${p.id}" is a rejected object for ${style}`);
      else if (!objects.has(p.id)) errors.push(`${at}: "${p.id}" is not an object in the ${style} catalog`);
      else {
        stats.objectsValid++;
        okObjects.add(p.id);
      }
    } else if (p.kind === "technique") {
      // A micro move on the graphic lane is valid even when the pack's TECHNIQUES list predates the micro table.
      if (laneRaw && MICRO_MOVES.some((m) => m.id === p.id && m.styles.includes(style)) && !deny.has(p.id)) {
        stats.techniquesValid++;
        okTechniques.add(p.id);
      } else if (!techniques.has(p.id)) errors.push(`${at}: "${p.id}" is not a technique id`);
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

  if (plan.music?.id && !(ctx.music ?? []).includes(plan.music.id)) errors.push(`music "${plan.music.id}" is not a track in the pack's MUSIC list`);

  const seconds = words.length ? words[words.length - 1]!.end : 0;
  if (seconds > 0 && stats.picks > 0 && seconds / stats.picks > 8) warnings.push(`sparse: one pick per ${(seconds / stats.picks).toFixed(1)} s`);

  stats.distinctObjects = okObjects.size;
  stats.distinctTechniques = okTechniques.size;
  const used = lanes.camera + lanes.cuts + lanes.pictures + lanes.sounds > 0;
  return { ok: errors.length === 0, errors: errors.slice(0, 40), warnings: warnings.slice(0, 40), stats, ...(used ? { lanes } : {}) };
}
