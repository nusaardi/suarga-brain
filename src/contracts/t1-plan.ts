// T1, edit plan: the model picks catalog objects and micro techniques and pins each to spoken words.
// Ids are plain strings, not enums: the checker (src/check.ts) decides whether they exist in the pack,
// so "used a valid id" stays a measurement instead of something the decoder guarantees.
import { movesText } from "../micro.ts";
import type { JsonSchema } from "../schema.ts";

/** Lanes of the layered cut sheet, like the tracks of an editor's timeline. A pick without one is "graphic". */
export const LANES = ["graphic", "camera", "cut", "picture", "sound"] as const;
export type Lane = (typeof LANES)[number];
/** Sound effect kinds the sound lane may ask for; code maps each to a library file. */
export const SOUND_KINDS = ["whoosh", "pop", "click", "riser", "impact", "chime", "type", "shutter"] as const;
/** Where code should look for a picture-lane image. */
export const PICTURE_SOURCES = ["upload", "library", "web"] as const;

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
  /** Layered contract only: the timeline track this pick sits on. */
  lane?: Lane;
  /** Picture lane: 1-4 spoken words naming the thing to show; code finds the image. */
  ask?: string;
  /** Picture lane: where to look for it. */
  from?: (typeof PICTURE_SOURCES)[number] | "";
}

export interface EditPlan {
  style: string;
  format_id: string;
  hook_formula: string;
  picks: Pick[];
  /** Which workspace-memory rules the plan followed, in a few words each. */
  memory_used: string[];
  /** Layered contract only: the music bed (id "" = no music). */
  music?: { id: string; why: string };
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


// ---------------------------------------------------------------------------------------------------------------
// Layered cut sheet (production): the same plan, with a lane per pick so one moment can carry a graphic AND a
// camera move AND a transition AND a picture AND a sound, the way an editor stacks tracks. The single-lane
// contract above stays for the small local modes (lean, compact, grammar), which only ever fill the graphic lane.
// ---------------------------------------------------------------------------------------------------------------

export const T1_LAYERED_SCHEMA: JsonSchema = (() => {
  const s = structuredClone(T1_SCHEMA) as any;
  s.required = [...s.required, "music"];
  s.properties.music = {
    type: "object",
    additionalProperties: false,
    required: ["id", "why"],
    properties: { id: { type: "string", maxLength: 60 }, why: { type: "string", maxLength: 120 } },
  };
  const picks = s.properties.picks;
  picks.maxItems = 160;
  const item = picks.items;
  item.required = ["lane", ...item.required, "ask", "from"];
  item.properties = {
    lane: { type: "string", enum: [...LANES] },
    ...item.properties,
    ask: { type: "string", maxLength: 40 },
    from: { type: "string", enum: ["", ...PICTURE_SOURCES] },
  };
  return s as JsonSchema;
})();

/** Styles whose camera and cut moves the instructions list (the production styles). */
export const LAYERED_STYLES = ["ali-abdaal", "brooks", "kallaway", "podcast-minimal", "faceless", "faceless-brooks"] as const;

export const T1_LAYERED_INSTRUCTIONS = `
You are editing one short vertical video the way a video editor builds a timeline. The JOB gives the style, the
transcript (every word with its index) and any notes. Code will cut and render; you choose what goes where.

Return:
- style: the style named in the JOB.
- format_id: the FORMATS id that fits this script. hook_formula: the hook formula id the opening uses (or "").
- picks: the cut sheet, in time order. Each pick sits on one lane and covers spoken words word_i..end_i.
  Lanes are separate tracks. The same words may carry one pick on each lane; never two picks on the same lane.
  - lane "graphic": text and graphics. kind "object" with an object id from that style's CATALOG (never a rejected
    one), or kind "technique" with a TECHNIQUES id from that style's micro.renders (any other technique renders
    nothing). Follow the style's scriptMap and rules: what the sentence says decides the object.
  - lane "camera": a camera move on the recording. kind "technique", id from the CAMERA AND CUT MOVES list below
    for this style. word_i is the word the move lands on; end_i is where it lets go.
  - lane "cut": a transition. kind "technique", id from the same list. Put it on the first word after a change of
    thought or a cut, with end_i = word_i.
  - lane "picture": an image over or beside the speaker. kind "object", id "picture". ask = 1 to 4 words spoken in
    that span that name a concrete, showable thing ("coffee cup", "bank statement"); from = "upload" when the notes
    say the client uploaded images, otherwise "library" for an everyday object or "web" for a named product, place
    or screen. Only for concrete nouns; never for ideas, feelings or numbers. "library" finds the things the
    PICTURES section lists, and only in styles whose sound.pictures is true.
  - lane "sound": a sound effect. kind "object", id one of: ${SOUND_KINDS.join(", ")}. word_i = end_i = the word it
    lands on. Tie each sound to something that happens on screen at that word (a graphic entering, a cut, a
    number landing); never a sound on its own.
  - text: graphic lane only. The on-screen words, copied from the words spoken in that span (at most 5 words,
    numbers exactly as spoken). Keep the words that carry the point and drop filler ("so", "and the", "is"): on
    screen "full of videos" not "Is full of videos". "" when the object shows no words. Never add words nobody says.
  - ask and from: "" on every lane except picture.
  - ref: when the library has REFERENCES, the reference card id whose shots show this move; otherwise "".
  - why: a few words.
- music: the music bed. id = a track id from the JOB's MUSIC list that fits the mood and pace (the MUSIC section
  gives each track's genre, moods and length, and the moods the style suits), or "" when the JOB lists no music or
  the style is speech only. why: a few words.
- memory_used: the workspace-memory rules you applied (empty when there is no memory).
Workspace memory is the client's standing direction and overrides the style's defaults.

Build it in three acts:
- Opening (the first 3 seconds): the densest part. A graphic on the hook, a camera move where the style has one,
  and one sound. The viewer decides here.
- Body: one graphic per sentence, and let it breathe: alternate a busy sentence (graphic + camera or picture) with
  a quiet one (graphic only, or nothing). Put the camera move on the word that carries the point.
- Close: one clear call to action, nothing competing with it.
Vary the graphic lane: do not use the same object three times in a row, and no single object for more than 40% of
the graphic picks, unless the style's catalog offers nothing else that fits.
Keep to the style's micro budget: budget_per_min counts every camera, cut and technique move together, and each
move in micro.limits has its own cap and spacing. Code adds camera moves up to camera_floor_per_min itself.

CAMERA AND CUT MOVES per style (a move not listed for the style is refused):
${movesText(LAYERED_STYLES)}
`.trim();

export const T1_LAYERED_INSTRUCTIONS_DIRECT = T1_LAYERED_INSTRUCTIONS + "\n" + T1_DIRECT;
