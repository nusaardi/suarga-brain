// T2, hooks: pick 5 proven hooks from the outlier library and adapt each to this topic.
import type { JsonSchema } from "../schema.ts";
import type { PackScope } from "../scope.ts";

export interface HookPick {
  hook_id: string;
  adapted_line: string;
  why: string;
}
export interface HookAnswer {
  picks: HookPick[];
}

export const HOOK_COUNT = 5;
export const HOOK_LINE_MAX = 140;

export const T2_SCHEMA: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["picks"],
  properties: {
    picks: {
      type: "array",
      minItems: HOOK_COUNT,
      maxItems: HOOK_COUNT,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["hook_id", "adapted_line", "why"],
        properties: {
          hook_id: { type: "string", maxLength: 12 },
          adapted_line: { type: "string", maxLength: HOOK_LINE_MAX },
          why: { type: "string", maxLength: 200 },
        },
      },
    },
  },
};

export const T2_INSTRUCTIONS = `
Pick the ${HOOK_COUNT} hooks from the OUTLIER HOOK LIBRARY whose move fits the JOB's topic best (prefer high
multiples). For each, return its [id] without brackets and the hook rewritten for this topic in one spoken
line of at most ${HOOK_LINE_MAX} characters. Keep the original's move; never invent numbers or names.
`.trim();

export function checkHooks(a: HookAnswer, scope: PackScope): string[] {
  const errors: string[] = [];
  if (a.picks.length !== HOOK_COUNT) errors.push(`expected ${HOOK_COUNT} hooks, got ${a.picks.length}`);
  const seen = new Set<string>();
  a.picks.forEach((p, n) => {
    if (!scope.hooks.has(p.hook_id)) errors.push(`hook ${n + 1}: "${p.hook_id}" is not in the pack's hook library`);
    if (seen.has(p.hook_id)) errors.push(`hook ${n + 1}: "${p.hook_id}" is picked twice`);
    seen.add(p.hook_id);
    const line = p.adapted_line.trim();
    if (!line) errors.push(`hook ${n + 1}: adapted_line is empty`);
    if (line.length > HOOK_LINE_MAX) errors.push(`hook ${n + 1}: adapted_line is ${line.length} characters (max ${HOOK_LINE_MAX})`);
  });
  return errors;
}
