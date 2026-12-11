// T1, edit plan: the model picks catalog objects and micro techniques and pins each to spoken words.
// Ids are plain strings, not enums: the checker (src/check.ts) decides whether they exist in the pack,
// so "used a valid id" stays a measurement instead of something the decoder guarantees.
import type { JsonSchema } from "../schema.ts";

export interface Pick {
  /** First spoken word the pick starts on (index into the transcript). */
  word_i: number;
  /** Last spoken word it covers. */
  end_i: number;
  kind: "object" | "technique";
  /** Catalog object id (kind object) or technique id (kind technique). */
  id: string;
  /** On-screen words, taken from what is said inside the span; "" for none. */
  text: string;
  /** Reference card id that shows this move, or "". */
  ref: string;
  /** Short reason; dropped by the lean modes (it only costs output and reasoning time). */
  why?: string;
}

export interface EditPlan {
  style: string;
  format_id: string;
  hook_formula: string;
  picks: Pick[];
  /** Which workspace-memory rules the plan followed, in a few words each. */
  memory_used: string[];
}

export const T1_SCHEMA: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["style", "format_id", "hook_formula", "picks", "memory_used"],
  properties: {
    style: { type: "string" },
    format_id: { type: "string", maxLength: 60 },
    hook_formula: { type: "string", maxLength: 20 },
    picks: {
      type: "array",
      minItems: 1,
      maxItems: 80,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["word_i", "end_i", "kind", "id", "text", "ref", "why"],
        properties: {
          word_i: { type: "integer", minimum: 0 },
          end_i: { type: "integer", minimum: 0 },
          kind: { type: "string", enum: ["object", "technique"] },
          id: { type: "string", maxLength: 60 },
          text: { type: "string", maxLength: 60 },
          ref: { type: "string", maxLength: 20 },
          why: { type: "string", maxLength: 200 },
        },
      },
    },
    memory_used: { type: "array", maxItems: 20, items: { type: "string", maxLength: 120 } },
  },
};

export const T1_INSTRUCTIONS = `
You are planning the edit of one short vertical video. The JOB gives the style, the transcript (every word
with its index) and any notes. Code will cut and render; you only choose what goes where.

Return:
- style: the style named in the JOB.
- format_id: the FORMATS id that fits this script. hook_formula: the hook formula id the opening uses (or "").
- picks: the edit, in time order. Each pick covers spoken words word_i..end_i (indexes from the transcript).
  - kind "object": id is an object id from that style's CATALOG (never a rejected one). Follow the style's
    scriptMap and rules: what the sentence says decides the object.
  - kind "technique": id is a TECHNIQUES id the style allows (never one in its micro.deny list).
  - text: the on-screen words for this pick, copied from the words spoken in that span (at most 5 words,
    numbers exactly as spoken), or "" when the object shows no words. Never add words nobody says.
  - ref: when the library has REFERENCES, the reference card id whose shots show this move; otherwise "".
  - why: a few words.
- memory_used: the workspace-memory rules you applied (empty when there is no memory).
Workspace memory is the client's standing direction and overrides the style's defaults.
Aim for one pick every 2-4 seconds of speech; do not stack two text objects on the same words.
`.trim();

/** T1 schema without the per-pick "why" (lean modes). */
export const T1_SCHEMA_LEAN: JsonSchema = (() => {
  const s = structuredClone(T1_SCHEMA) as any;
  const item = s.properties.picks.items;
  delete item.properties.why;
  item.required = item.required.filter((k: string) => k !== "why");
  return s as JsonSchema;
})();

/** Appended to the instructions in the fast modes: decide, do not deliberate. */
export const T1_DIRECT = `
Decide directly. For each sentence take the first id that fits the style's scriptMap and rules; do not
compare alternatives, do not draft the plan twice, do not re-check ids you copied from the library.
Return the JSON at once.
`.trim();

export const T1_INSTRUCTIONS_DIRECT = T1_INSTRUCTIONS + "\n" + T1_DIRECT;
export const T1_INSTRUCTIONS_LEAN = T1_INSTRUCTIONS.replace("  - why: a few words.\n", "") + "\n" + T1_DIRECT;
