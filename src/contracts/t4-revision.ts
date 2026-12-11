// T4, revision: a plain-language request ("less text at the start, calmer") becomes patch operations from a
// fixed list. Code applies them; the patched plan goes through the same plan checker as T1.
import type { JsonSchema } from "../schema.ts";
import type { EditPlan } from "./t1-plan.ts";

export const OPS = ["remove", "swap", "shift", "set_text", "set_knob", "set_music"] as const;
export const KNOBS = ["napas", "tempo", "intensitas", "emosi"] as const;
export type Op = (typeof OPS)[number];
export type Knob = (typeof KNOBS)[number];

export interface PatchOp {
  op: Op;
  /** 1-based pick number the op acts on (0 for set_knob / set_music). */
  pick_n: number;
  /** swap: the new object/technique id. set_music: the music id. Otherwise "". */
  id: string;
  /** shift: new word span. Otherwise -1. */
  word_i: number;
  end_i: number;
  /** set_text: new on-screen words (spoken words only). Otherwise "". */
  text: string;
  /** set_knob: which knob and its new value, -1..1. Otherwise "" and 0. */
  knob: Knob | "";
  value: number;
}
export interface RevisionAnswer {
  ops: PatchOp[];
}
export interface Revised {
  plan: EditPlan;
  knobs: Partial<Record<Knob, number>>;
  music: string | null;
}

export const T4_SCHEMA: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["ops"],
  properties: {
    ops: {
      type: "array",
      minItems: 1,
      maxItems: 30,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["op", "pick_n", "id", "word_i", "end_i", "text", "knob", "value"],
        properties: {
          op: { type: "string", enum: OPS },
          pick_n: { type: "integer", minimum: 0 },
          id: { type: "string", maxLength: 60 },
          word_i: { type: "integer", minimum: -1 },
          end_i: { type: "integer", minimum: -1 },
          text: { type: "string", maxLength: 60 },
          knob: { type: "string", enum: ["", ...KNOBS] },
          value: { type: "number", minimum: -1, maximum: 1 },
        },
      },
    },
  },
};

export const T4_INSTRUCTIONS = `
The JOB gives the current plan (numbered picks), the client's comment and the workspace taste profile.
Return the smallest list of patch ops that does what the comment asks:
remove (pick_n), swap (pick_n + new id from the same style's catalog or allowed techniques), shift (pick_n +
new word_i/end_i), set_text (pick_n + spoken words only), set_knob (knob napas|tempo|intensitas|emosi, value
-1..1), set_music (id). Unused fields: id "", text "", knob "", word_i/end_i -1, value 0, pick_n 0.
`.trim();

/** Apply ops in order. Structural problems are returned as errors; ids and text are left to checkPlan. */
export function applyOps(plan: EditPlan, ops: PatchOp[]): { revised: Revised; errors: string[] } {
  const errors: string[] = [];
  const picks = plan.picks.map((p) => ({ ...p }));
  const removed = new Set<number>();
  const knobs: Revised["knobs"] = {};
  let music: string | null = null;
  ops.forEach((o, n) => {
    const at = `op ${n + 1} (${o.op})`;
    const needsPick = o.op === "remove" || o.op === "swap" || o.op === "shift" || o.op === "set_text";
    const p = picks[o.pick_n - 1];
    if (needsPick && (!p || removed.has(o.pick_n))) {
      errors.push(`${at}: pick ${o.pick_n} does not exist`);
      return;
    }
    switch (o.op) {
      case "remove":
        removed.add(o.pick_n);
        break;
      case "swap":
        if (!o.id) errors.push(`${at}: swap needs an id`);
        else p!.id = o.id;
        break;
      case "shift":
        if (o.word_i < 0 || o.end_i < o.word_i) errors.push(`${at}: shift needs 0 <= word_i <= end_i`);
        else Object.assign(p!, { word_i: o.word_i, end_i: o.end_i });
        break;
      case "set_text":
        p!.text = o.text;
        break;
      case "set_knob":
        if (!o.knob) errors.push(`${at}: set_knob needs a knob`);
        else knobs[o.knob] = Math.max(-1, Math.min(1, o.value));
        break;
      case "set_music":
        if (!o.id) errors.push(`${at}: set_music needs an id`);
        else music = o.id;
        break;
    }
  });
  const kept = picks.filter((_, i) => !removed.has(i + 1)).sort((a, b) => a.word_i - b.word_i);
  return { revised: { plan: { ...plan, picks: kept }, knobs, music }, errors };
}
