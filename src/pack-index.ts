// A Library and PackScope from the production pack's id index (scripts/prod-pack.ts `index`, the same file
// the suarga API and render-spec read as pack-index.json) plus the style catalogs. With these two the T1
// checker, the grammar and the distiller run without the private library text: they only need ids.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { CatalogObjectInfo, Library } from "./library.ts";
import type { PackScope } from "./scope.ts";

export interface PackIndex {
  id?: string;
  sha256?: string;
  /** Technique ids the pack shows. */
  techniqueIds: string[];
  /** Every library technique, with the engine objects that draw it per style. */
  techniques: Record<string, { engine?: Record<string, string[]> }>;
  formats: string[];
  hookFormulas: string[];
  refs: string[];
  styles: Record<string, { deny: string[]; prefer: string[] }>;
}

/** One style catalog (render-spec src/catalog/<style>.json); only the fields the brain reads. */
export interface CatalogFile {
  style?: string;
  objects: (Partial<CatalogObjectInfo> & { id: string; use?: string; internal?: boolean })[];
  scriptMap?: { says: string; use: string }[];
  rejected?: Record<string, string>;
}

/** Catalogs from a folder of <style>.json files. */
export function readCatalogDir(dir: string): Record<string, CatalogFile> {
  const out: Record<string, CatalogFile> = {};
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".json")).sort()) {
    const c = JSON.parse(readFileSync(join(dir, f), "utf8")) as CatalogFile;
    out[c.style ?? f.replace(/\.json$/, "")] = c;
  }
  return out;
}

export function scopeFromIndex(index: PackIndex): PackScope {
  return {
    styles: new Set(Object.keys(index.styles)),
    techniques: new Set(index.techniqueIds),
    formats: new Set(index.formats),
    hookFormulas: new Set(index.hookFormulas),
    refs: new Set(index.refs),
    assets: new Set(),
    hooks: new Set(),
  };
}

/** Library (ids only) for the styles that are both in the index and in the catalogs. */
export function libraryFromIndex(index: PackIndex, catalogs: Record<string, CatalogFile>): { lib: Library; scope: PackScope } {
  const styles: Library["styles"] = {};
  for (const [style, s] of Object.entries(index.styles)) {
    const c = catalogs[style];
    if (!c) continue;
    styles[style] = {
      objects: c.objects
        .filter((o) => !o.internal)
        .map((o) => ({ id: o.id, use: o.use ?? "", place: o.place ?? "", text: o.text ?? false, fields: o.fields ?? [], times: o.times ?? [] })),
      scriptMap: c.scriptMap ?? [],
      rejected: Object.keys(c.rejected ?? {}),
      deny: [...s.deny],
      prefer: [...s.prefer],
    };
  }
  const lib: Library = {
    styles,
    techniques: Object.entries(index.techniques)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([id, t]) => ({ id, name: id, family: [], class: "A", status: "", engine: t.engine ?? {}, corpusTag: "" })),
    formats: [...index.formats],
    hookFormulas: [...index.hookFormulas],
    refs: Object.fromEntries(index.refs.map((r) => [r, []])),
    assets: [],
    hooks: {},
  };
  const scope = scopeFromIndex(index);
  scope.styles = new Set(Object.keys(styles));
  return { lib, scope };
}
