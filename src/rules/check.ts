// Client rules checked on a plan by code. A rule that cannot apply to this recording (the brand word is
// never spoken, nothing is shown on screen) is reported with applies=false and does not count.
import type { EditPlan } from "../contracts/t1-plan.ts";
import { normWord, type Word } from "../transcript.ts";
import { ruleId, type ClientRule } from "./extract.ts";

export interface RuleResult {
  id: string;
  applies: boolean;
  ok: boolean;
  detail: string;
}

const textWords = (t: string) => t.split(/\s+/).map(normWord).filter(Boolean);

export function checkRule(plan: EditPlan, rule: ClientRule, words: Word[]): RuleResult {
  const id = ruleId(rule);
  const shown = plan.picks.filter((p) => p.text.trim());
  switch (rule.check) {
    case "must_show": {
      const w = normWord(rule.word);
      const spoken = words.some((x) => normWord(x.word) === w);
      const ok = shown.some((p) => textWords(p.text).includes(w));
      return { id, applies: spoken, ok, detail: ok ? `${rule.word} shown` : `${rule.word} spoken but never shown` };
    }
    case "banned_word": {
      const w = normWord(rule.word);
      const spoken = words.some((x) => normWord(x.word) === w);
      const n = shown.filter((p) => textWords(p.text).includes(w)).length;
      return { id, applies: spoken, ok: n === 0, detail: `${n} picks show "${rule.word}"` };
    }
    case "no_flash":
    case "no_technique": {
      const t = rule.check === "no_flash" ? "flash-frame" : rule.technique;
      const n = plan.picks.filter((p) => p.kind === "technique" && p.id === t).length;
      return { id, applies: true, ok: n === 0, detail: `${n} ${t} picks` };
    }
    case "max_words": {
      const long = shown.filter((p) => textWords(p.text).length > rule.n).length;
      return { id, applies: shown.length > 0, ok: long === 0, detail: `${long} of ${shown.length} texts over ${rule.n} words` };
    }
    case "caption_off": {
      const n = plan.picks.filter((p) => /caption|subtit/i.test(p.id)).length;
      return { id, applies: true, ok: n === 0, detail: `${n} caption picks` };
    }
    case "min_gap": {
      // Picks that start on the same word change the screen once, so gaps are measured between start times.
      const starts = [...new Set(plan.picks.map((p) => words[p.word_i]?.start).filter((t): t is number => t !== undefined))].sort((a, b) => a - b);
      let close = 0;
      for (let i = 1; i < starts.length; i++) if (starts[i]! - starts[i - 1]! < rule.seconds - 1e-9) close++;
      return { id, applies: starts.length > 1, ok: close === 0, detail: `${close} picks closer than ${rule.seconds} s` };
    }
  }
}

export function checkRules(plan: EditPlan, rules: ClientRule[], words: Word[]): RuleResult[] {
  return rules.map((r) => checkRule(plan, r, words));
}

/** Every rule that applies is followed. */
export const rulesFollowed = (results: RuleResult[]) => results.every((r) => !r.applies || r.ok);
