// Turns the model's picks into the engine's edit-plan shape: every item names an engine object and pins
// its in/out times to spoken words ({"i": index, "w": word}, with "akhir": true for "after this word").
// Techniques become the engine object that already draws them in this style; a technique with no engine
// object yet is listed under `pending` (the renderer port backlog) instead of being dropped silently.
// The per-style field layout (scenes, slots, themes) is filled in by the private engine adapter.
import type { EditPlan } from "./contracts/t1-plan.ts";
import type { Library } from "./library.ts";
import type { Word } from "./transcript.ts";

export interface WordTime {
  i: number;
  w: string;
  akhir?: true;
}

export interface EngineItem {
  obj: string;
  masuk: WordTime;
  keluar: WordTime;
  text?: string;
  technique?: string;
  ref?: string;
}

export interface EnginePlan {
  style: string;
  format: string;
  hookFormula: string;
  items: EngineItem[];
  pending: { technique: string; at: WordTime; why: string }[];
}

const clean = (w: string) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

export function translate(plan: EditPlan, words: Word[], lib: Library): EnginePlan {
  const at = (i: number, akhir = false): WordTime => ({ i, w: clean(words[i]?.word ?? ""), ...(akhir ? { akhir: true as const } : {}) });
  const tech = new Map(lib.techniques.map((t) => [t.id, t]));
  const objects = new Set(lib.styles[plan.style]?.objects.map((o) => o.id) ?? []);
  const out: EnginePlan = { style: plan.style, format: plan.format_id, hookFormula: plan.hook_formula, items: [], pending: [] };
  for (const p of plan.picks) {
    const masuk = at(p.word_i);
    const keluar = at(Math.max(p.end_i, p.word_i), true);
    if (p.kind === "object") {
      out.items.push({ obj: p.id, masuk, keluar, ...(p.text ? { text: p.text } : {}), ...(p.ref ? { ref: p.ref } : {}) });
      continue;
    }
    const engine = tech.get(p.id)?.engine[plan.style]?.[0];
    if (engine) out.items.push({ obj: objects.has(engine) ? engine : engine.split(":")[0]!, masuk, keluar, technique: p.id, ...(p.ref ? { ref: p.ref } : {}) });
    else out.pending.push({ technique: p.id, at: masuk, why: p.why ?? "" });
  }
  out.items.sort((a, b) => a.masuk.i - b.masuk.i);
  return out;
}
