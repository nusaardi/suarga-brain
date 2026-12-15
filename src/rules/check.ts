// Hold an edit plan to the client's rules, by code. One result per rule: whether it applies to this
// transcript (a must-show word that is never spoken cannot be shown), whether the plan keeps it, and which
// picks break it. Used by the eval (scoring), the distiller (examples that break a rule are left out) and the
// local harness; `ruleErrors` turns the failures into checker lines a retry can quote.
import type { EditPlan } from "../contracts/t1-plan.ts";
import { normWord, type Word } from "../transcript.ts";
import { CAPTION_IDS, FLASH_IDS, ruleLine, type ClientRule } from "./types.ts";

export interface RuleResult {
  rule: ClientRule;
  applies: boolean;
  ok: boolean;
  detail: string;
  /** 1-based pick numbers that break the rule. */
  picks: number[];
}

const tokens = (t: string) => t.split(/[\s/]+/).map(normWord).filter(Boolean);
/** "steps" on screen matches "step", and the other way round (as the T1 checker does). */
const hasWord = (text: string, w: string) => tokens(text).some((t) => t === w || t.replace(/s$/, "") === w || w.replace(/s$/, "") === t);
/** Starts closer than this to the limit still pass (word times are rounded to 10 ms). */
const GAP_SLACK = 0.05;

export function checkRule(rule: ClientRule, plan: EditPlan, words: readonly Word[]): RuleResult {
  const picks = plan.picks ?? [];
  const shown = picks.map((p, i) => ({ p, n: i + 1 })).filter(({ p }) => (p.text ?? "").trim());
  const spoken = new Set(words.map((w) => normWord(w.word)));
  const out = (applies: boolean, bad: number[], detail: string): RuleResult => ({ rule, applies, ok: bad.length === 0, detail, picks: bad });
  switch (rule.kind) {
    case "max_words": {
      const n = rule.n ?? Infinity;
      const bad = shown.filter(({ p }) => tokens(p.text).length > n).map((x) => x.n);
      return out(shown.length > 0, bad, `${bad.length} of ${shown.length} texts over ${rule.n} words`);
    }
    case "must_show": {
      const w = rule.word ?? "";
      const said = spoken.has(w) || [...spoken].some((s) => s.replace(/s$/, "") === w);
      const ok = shown.some(({ p }) => hasWord(p.text, w));
      return { rule, applies: said, ok: !said || ok, detail: ok ? `"${w}" shown` : said ? `"${w}" spoken but never shown` : `"${w}" never spoken`, picks: [] };
    }
    case "banned_word": {
      const w = rule.word ?? "";
      const bad = shown.filter(({ p }) => hasWord(p.text, w)).map((x) => x.n);
      return out(spoken.has(w) || bad.length > 0, bad, `${bad.length} picks show "${w}"`);
    }
    case "no_flash": {
      const bad = picks.flatMap((p, i) => (FLASH_IDS.has(p.id) ? [i + 1] : []));
      return out(true, bad, `${bad.length} flash picks`);
    }
    case "caption_off": {
      const bad = picks.flatMap((p, i) => (CAPTION_IDS.has(p.id) ? [i + 1] : []));
      return out(true, bad, `${bad.length} caption picks`);
    }
    case "min_gap": {
      // Picks that start on the same word are one moment (an object and its entrance technique).
      const n = rule.n ?? 0;
      const starts = new Map<number, number>();
      picks.forEach((p, i) => {
        const w = words[p.word_i];
        if (w && !starts.has(p.word_i)) starts.set(p.word_i, i + 1);
      });
      const moments = [...starts.entries()].map(([wi, pick]) => ({ t: words[wi]!.start, pick })).sort((a, b) => a.t - b.t);
      const bad: number[] = [];
      let tight = Infinity;
      for (let i = 1; i < moments.length; i++) {
        const gap = moments[i]!.t - moments[i - 1]!.t;
        tight = Math.min(tight, gap);
        if (gap < n - GAP_SLACK) bad.push(moments[i]!.pick);
      }
      return out(moments.length > 1, bad, moments.length > 1 ? `tightest gap ${tight.toFixed(2)} s, ${bad.length} under ${n} s` : "one moment");
    }
  }
}

export function checkRules(plan: EditPlan, words: readonly Word[], rules: readonly ClientRule[]): RuleResult[] {
  return rules.map((r) => checkRule(r, plan, words));
}

/** Checker lines for the rules a plan breaks (empty when it keeps them all). */
export function ruleErrors(results: readonly RuleResult[]): string[] {
  return results
    .filter((r) => r.applies && !r.ok)
    .map((r) => `client rule ${ruleLine(r.rule)}: broken (${r.detail}${r.picks.length ? `; picks ${r.picks.slice(0, 8).join(", ")}` : ""})`);
}
