// T5, take selection: code groups repeated sentences across clips; the model picks one take per group and
// the order of groups in the final cut.
import type { JsonSchema } from "../schema.ts";

export interface TakeGroup {
  group: string;
  takes: { id: string; text: string }[];
}
export interface TakeAnswer {
  choices: { group: string; take: string; why: string }[];
  order: string[];
}

export const T5_SCHEMA: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["choices", "order"],
  properties: {
    choices: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["group", "take", "why"],
        properties: { group: { type: "string", maxLength: 20 }, take: { type: "string", maxLength: 40 }, why: { type: "string", maxLength: 200 } },
      },
    },
    order: { type: "array", minItems: 1, items: { type: "string", maxLength: 20 } },
  },
};

export const T5_INSTRUCTIONS = `
The JOB lists groups of takes of the same sentence. Pick exactly one take per group (the clearest, most
complete delivery) and give the order of the groups for the final cut (every group exactly once).
`.trim();

export function checkTakes(a: TakeAnswer, groups: TakeGroup[]): string[] {
  const errors: string[] = [];
  const byGroup = new Map(groups.map((g) => [g.group, new Set(g.takes.map((t) => t.id))]));
  const chosen = new Map<string, number>();
  for (const c of a.choices) {
    const takes = byGroup.get(c.group);
    if (!takes) errors.push(`group "${c.group}" does not exist`);
    else if (!takes.has(c.take)) errors.push(`take "${c.take}" is not in group "${c.group}"`);
    chosen.set(c.group, (chosen.get(c.group) ?? 0) + 1);
  }
  for (const g of byGroup.keys()) {
    const k = chosen.get(g) ?? 0;
    if (k !== 1) errors.push(`group "${g}" has ${k} takes chosen (needs exactly 1)`);
  }
  const ord = new Set(a.order);
  if (ord.size !== a.order.length) errors.push("order repeats a group");
  if (a.order.length !== byGroup.size || a.order.some((g) => !byGroup.has(g))) errors.push("order must list every group exactly once");
  return errors;
}
