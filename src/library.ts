// The id index of the built library (packs/out/library.json). The checker uses it to reject ids the model
// invents, and the pack composer uses it to know which ids each pack size actually shows the model.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./env.ts";

export type TechniqueClass = "A" | "B" | "R" | "C" | "X";

export interface CatalogObjectInfo {
  id: string;
  use: string;
  place: string;
  text: boolean;
  fields: string[];
  times: string[];
}

export interface StyleInfo {
  objects: CatalogObjectInfo[];
  /** "When the script says X, use object Y" rows from the catalog; the fallback planner follows them. */
  scriptMap: { says: string; use: string }[];
  rejected: string[];
  /** Technique ids this style does not use. */
  deny: string[];
  /** Technique ids that suit this style best. */
  prefer: string[];
  /** Technique ids the renderer draws in this style (native, an engine object with a template, or the micro layer). */
  renders?: string[];
}

export interface TechniqueInfo {
  id: string;
  name: string;
  family: string[];
  class: TechniqueClass;
  status: string;
  /** style -> engine object ids that already draw this technique. */
  engine: Record<string, string[]>;
  corpusTag: string;
}

export interface Library {
  styles: Record<string, StyleInfo>;
  techniques: TechniqueInfo[];
  formats: string[];
  hookFormulas: string[];
  /** Reference card id -> micro tags it shows (transitions, camera, motion, techniques). */
  refs: Record<string, string[]>;
  assets: string[];
  /** Hook id -> hook text (XL only). */
  hooks: Record<string, string>;
}

let cached: Library | null = null;

export function loadLibrary(path = join(ROOT, "packs/out/library.json")): Library {
  if (cached) return cached;
  if (!existsSync(path)) throw new Error("packs/out/library.json is missing: run `npm run packs` first.");
  cached = JSON.parse(readFileSync(path, "utf8")) as Library;
  return cached;
}

export const techniqueMap = (lib: Library) => new Map(lib.techniques.map((t) => [t.id, t]));
