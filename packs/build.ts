// Builds the static context packs S, L and XL plus the id index, from the local library sources.
//
//   node packs/build.ts            build packs/out/{S,L,XL}.txt, packs/out/library.json, packs/manifest.json
//   node packs/build.ts --check    build twice in memory and fail if any hash differs
//
// Byte order is fixed: static library first (this file), then workspace memory, then the job (both added
// per call by src/prompt.ts). S is a byte prefix of L, and L of XL, so a provider's prefix cache can serve
// the shared part. No timestamps go into hashed text, so two builds give the same hashes.
import { NO_TEMPLATE, renderable } from "../src/renderable.ts";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "../src/env.ts";
import type { CatalogObjectInfo, Library, StyleInfo, TechniqueClass, TechniqueInfo } from "../src/library.ts";
import { charsPerToken } from "../src/tokens.ts";
import { SOURCES, STYLES, need, readCatalog, readText, type Style } from "./sources.ts";
import { STYLE_RULES } from "./style-rules.ts";

type Json = Record<string, unknown>;
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const line = (o: unknown) => JSON.stringify(o);

export interface Section {
  name: string;
  title: string;
  items: number;
  text: string;
}

// ---------------------------------------------------------------- technique map

interface PetaRow {
  id: string;
  cls: TechniqueClass;
  match: string;
}

function readPeta(): Map<string, PetaRow> {
  need(SOURCES.techniqueMap, "technique map (set TECHNIQUE_MAP in .env)");
  const rows = new Map<string, PetaRow>();
  for (const l of readText(SOURCES.techniqueMap).split("\n")) {
    const m = l.match(/^\|\s*`([a-z0-9-]+)`[^|]*\|[^|]*\|[^|]*\|\s*([ABRCX])\s*\|\s*([^|]*)\|\s*$/);
    if (m && m[1] && m[2]) rows.set(m[1], { id: m[1], cls: m[2] as TechniqueClass, match: (m[3] ?? "").trim() });
  }
  return rows;
}

/** "brooks `dorong-pelan`; podcast-minimal `zoom`" -> { brooks: ["dorong-pelan"], "podcast-minimal": ["zoom"] }. */
function engineMatches(match: string, objectIds: Record<string, Set<string>>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const part of match.split(";")) {
    const p = part.trim();
    const style = [...STYLES].sort((a, b) => b.length - a.length).find((s) => p.startsWith(s + " "));
    if (!style) continue;
    for (const [, raw] of p.matchAll(/`([^`]+)`/g)) {
      const obj = (raw ?? "").split(":")[0]!;
      if (objectIds[style]?.has(obj)) (out[style] ??= []).includes(raw!) || out[style]!.push(raw!);
    }
  }
  return out;
}

// ---------------------------------------------------------------- sections

/** scriptMap rows that do not send the model to an object the renderer cannot draw. */
function drawableRows(style: string, rows: { says: string; use: string }[]) {
  const gone = (NO_TEMPLATE[style] ?? []).filter((id) => !id.includes(":"));
  const names = (use: string) => new Set(use.split(/[^A-Za-z0-9-]+/));
  return rows.filter((r) => !gone.some((id) => names(r.use).has(id)));
}

function catalogsSection(objectIds: Record<string, Set<string>>, styles: Record<string, StyleInfo>, techniques: Map<string, { family: string[] }>): Section {
  const lines: string[] = [];
  for (const style of STYLES) {
    const c = JSON.parse(readCatalog(style)) as Json & { objects: (Json & CatalogObjectInfo & { internal?: boolean; use: string; scenes?: string[] })[]; layers: (Json & CatalogObjectInfo & { use: string })[]; rejected: Record<string, string> };
    const objects = c.objects.filter((o) => !o.internal);
    objectIds[style] = new Set(objects.map((o) => o.id));
    const rules = STYLE_RULES[style];
    const deny = expandDeny(rules.deny, techniques);
    styles[style] = {
      objects: objects.map((o) => ({ id: o.id, use: o.use, place: o.place, text: o.text, fields: o.fields, times: o.times })),
      scriptMap: (c.scriptMap as { says: string; use: string }[] | undefined) ?? [],
      rejected: Object.keys(c.rejected ?? {}),
      deny,
      prefer: rules.prefer,
    };
    lines.push(
      line({
        style,
        character: rules.character,
        // The model is only offered objects the renderer can draw: a pick of one without a template is dropped at
        // compile time and leaves its sentence bare. The checker's index (styles[style].objects) keeps them all.
        objects: objects.filter((o) => renderable(style, o.id)).map((o) => ({ id: o.id, use: o.use, fields: o.fields, place: o.place, text: o.text, ...(o.scenes ? { scenes: o.scenes } : {}) })),
        layers: c.layers.map((o) => ({ id: o.id, use: o.use, place: o.place })),
        rejected: c.rejected,
        themes: c.themes,
        backdrops: c.backdrops,
        sceneModes: c.sceneModes,
        safeZone: c.safeZone,
        scriptMap: drawableRows(style, (c.scriptMap as { says: string; use: string }[] | undefined) ?? []),
        rules: c.rules,
        micro: { prefer: rules.prefer, deny, notes: rules.notes },
      }),
    );
  }
  return { name: "catalogs", title: "STYLE CATALOGS: every object the renderer can draw, per style, with the style's micro-technique palette", items: STYLES.length, text: lines.join("\n") };
}

function expandDeny(deny: string[], techniques: Map<string, { family: string[] }>): string[] {
  const out: string[] = [];
  for (const d of deny) {
    if (d.startsWith("family:")) {
      const fam = d.slice(7);
      for (const [id, t] of techniques) if (t.family[0] === fam) out.push(id);
    } else out.push(d);
  }
  return [...new Set(out)].sort();
}

interface KamusEntry {
  id: string;
  nama: string;
  nama_industri: string;
  keluarga: string[];
  definisi: string;
  pakai_saat: string;
  jangan_saat: string;
  durasi_s: number[] | null;
  status: string;
  tag_korpus: string | string[] | null;
}

function readKamus(): KamusEntry[] {
  need(SOURCES.techniques, "technique list (set TECHNIQUES_JSON in .env)");
  const k = JSON.parse(readText(SOURCES.techniques)) as { teknik: KamusEntry[] };
  return [...k.teknik].sort((a, b) => a.id.localeCompare(b.id));
}

function techniquesSection(kamus: KamusEntry[], peta: Map<string, PetaRow>, objectIds: Record<string, Set<string>>, out: TechniqueInfo[]): Section {
  const lines: string[] = [];
  for (const t of kamus) {
    const row = peta.get(t.id);
    const cls = row?.cls ?? "C";
    if (cls !== "A" && cls !== "B") continue;
    const engine = engineMatches(row?.match ?? "", objectIds);
    const corpusTag = Array.isArray(t.tag_korpus) ? t.tag_korpus.join(",") : (t.tag_korpus ?? "");
    out.push({ id: t.id, name: t.nama_industri, family: t.keluarga, class: cls, status: t.status, engine, corpusTag });
    lines.push(
      line({
        id: t.id,
        name: t.nama_industri,
        family: t.keluarga,
        class: cls,
        status: t.status === "terbukti" ? "proven" : t.status === "uji" ? "testing" : t.status,
        definition: t.definisi,
        use_when: t.pakai_saat,
        avoid_when: t.jangan_saat,
        duration_s: t.durasi_s,
        engine,
        corpus_tag: corpusTag,
      }),
    );
  }
  return {
    name: "techniques",
    title: "MICRO TECHNIQUE DICTIONARY: class A works on top of the recording, class B needs a full graphic scene. `engine` names catalog objects that already draw it",
    items: lines.length,
    text: lines.join("\n"),
  };
}

function formatsSection(lib: Library): Section {
  need(SOURCES.formats, "format library (set FORMATS_JSON in .env)");
  const p = JSON.parse(readText(SOURCES.formats)) as { format: Json[]; hook: Json[]; ramuan: Json; bentrok: unknown[] };
  const lines: string[] = [];
  const formats = [...p.format].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const hooks = [...p.hook].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  lib.formats = formats.map((f) => String(f.id));
  lib.hookFormulas = hooks.map((h) => String(h.id));
  for (const f of formats) lines.push(line({ kind: "format", ...f }));
  for (const h of hooks) lines.push(line({ kind: "hook-formula", ...h }));
  lines.push(line({ kind: "mixes", ramuan: p.ramuan, clashes: p.bentrok }));
  return { name: "formats", title: "SCRIPT FORMATS (beat skeletons) AND HOOK FORMULAS", items: formats.length + hooks.length, text: lines.join("\n") };
}

interface Card {
  id: string;
  title: string;
  brand: string;
  duration_s: number;
  style_family?: { primary?: string };
  pola_naskah_family?: string;
  motion_vocab?: Json;
  transitions?: Json;
  editing?: { asl_s?: number; pace?: string; cut_on_beat?: string; first_cut_s?: number };
  techniques?: { tag: string; t?: number; description?: string; build?: string; reuse_for?: string; difficulty?: string }[];
  shots?: { i: number; t0: number; t1: number; shot_type?: string; camera?: string; motion?: string; transition_in?: { tag?: string; detail?: string } | null; visual_device?: string; line_type?: string | null }[];
  why_it_works?: string[];
  structure?: unknown[];
}

function refsSection(lib: Library): Section {
  need(SOURCES.corpus, "reference corpus (set REF_CORPUS in .env)");
  const ids = readdirSync(SOURCES.corpus).filter((d) => existsSync(join(SOURCES.corpus, d, "card.json"))).sort();
  const lines: string[] = [];
  for (const id of ids) {
    const c = JSON.parse(readText(join(SOURCES.corpus, id, "card.json"))) as Card;
    const tags = new Set<string>();
    for (const t of c.techniques ?? []) tags.add(t.tag);
    for (const s of c.shots ?? []) if (s.transition_in?.tag) tags.add(s.transition_in.tag);
    for (const k of Object.keys((c.transitions?.counts as Json | undefined) ?? {})) tags.add(k);
    lib.refs[c.id] = [...tags].sort();
    // Micro layer only: transitions, motion, camera, technique builds and when to reuse them. No colour, type or layout.
    lines.push(
      line({
        ref: c.id,
        title: c.title,
        brand: c.brand,
        duration_s: c.duration_s,
        family: c.style_family?.primary,
        script_family: c.pola_naskah_family,
        editing: c.editing ? { asl_s: c.editing.asl_s, first_cut_s: c.editing.first_cut_s, pace: c.editing.pace, cut_on_beat: c.editing.cut_on_beat } : null,
        transitions: c.transitions,
        motion: c.motion_vocab,
        techniques: (c.techniques ?? []).map((t) => ({ tag: t.tag, t: t.t, what: t.description, build: t.build, reuse_for: t.reuse_for })),
        shots: (c.shots ?? []).map((s) => ({ i: s.i, t0: s.t0, t1: s.t1, type: s.shot_type, camera: s.camera, motion: s.motion, in: s.transition_in?.tag ?? null, in_detail: s.transition_in?.detail ?? null, device: s.visual_device, line: s.line_type })),
        structure: c.structure,
        why: c.why_it_works,
      }),
    );
  }
  return { name: "references", title: "REFERENCE FILMS: shot-by-shot micro breakdowns (cite them by `ref` id)", items: ids.length, text: lines.join("\n") };
}

function assetsSection(lib: Library): Section {
  need(SOURCES.assets, "asset index (set ASSET_INDEX in .env)");
  const rows = readText(SOURCES.assets)
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Json & { id: string; gaya: string; nama?: string; bentuk?: string; alias?: string[]; caption?: string; tags?: string[]; kategori?: string; sub?: string });
  rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  lib.assets = rows.map((r) => r.id);
  const lines = rows.map((r) => {
    if (r.gaya.startsWith("broll")) return `[${r.id}] photo: ${r.caption ?? r.nama ?? ""} | ${(r.tags ?? []).join(", ")}`;
    const alias = r.alias?.length ? ` | ${r.alias.join(", ")}` : "";
    return `[${r.id}] ${r.nama ?? ""}: ${r.bentuk ?? ""}${alias}`;
  });
  return { name: "assets", title: "ASSET INDEX: illustrated objects (terakota, flanel, dmz) and B-roll photos, cite by [id]", items: rows.length, text: lines.join("\n") };
}

function hooksSection(lib: Library): Section {
  const path = existsSync(SOURCES.hooks) ? SOURCES.hooks : SOURCES.hooksSample;
  const [head, ...rows] = readText(path).split("\n").filter(Boolean);
  const cols = (head ?? "").split("\t");
  const col = (r: string[], name: string) => r[cols.indexOf(name)] ?? "";
  // HOOKS_MIN_X keeps only hooks at or above that multiple (e.g. 1 = beat the account median) when a
  // smaller XL is needed; the default keeps all rows (XL is ~3.8M Savant tokens).
  // Ids follow the source file order, so they stay stable whatever the threshold.
  const minX = Number(process.env.HOOKS_MIN_X ?? 0);
  const lines: string[] = [];
  rows.forEach((raw, n) => {
    const r = raw.split("\t");
    const id = col(r, "id") || `h${String(n + 1).padStart(5, "0")}`;
    const x = Number.parseFloat(col(r, "kelipatan"));
    if (minX > 0 && !(x >= minX)) return;
    const text = col(r, "hook_text");
    lib.hooks[id] = text;
    const extra = [col(r, "teks_layar") && `on-screen: ${col(r, "teks_layar")}`, col(r, "gerak_hook") && `move: ${col(r, "gerak_hook")}`, col(r, "visual_awal") && `opening: ${col(r, "visual_awal")}`].filter(Boolean).join(" | ");
    lines.push(`[${id}] x${col(r, "kelipatan")} ${col(r, "niche")} / ${col(r, "format")} (${col(r, "id_pustaka_format")}): "${text}"${extra ? " | " + extra : ""}`);
  });
  return { name: "hooks", title: "OUTLIER HOOK LIBRARY: opening lines of reels that beat their account's median views (xN = multiple), cite by [id]", items: lines.length, text: lines.join("\n") };
}

// ---------------------------------------------------------------- packs

export const PREAMBLE = [
  "SUARGA BRAIN LIBRARY v1",
  "You are the chooser inside a video editor. Code cuts and renders; you only pick ids from this library.",
  "Rules: output only ids that appear in this library (style objects, technique ids, `ref` ids, [asset ids], [hook ids]).",
  "On-screen text must be words the speaker actually says. Never invent numbers, names, prices, logos or quotes.",
].join("\n");

export const PACKS: Record<string, string[]> = {
  S: ["catalogs", "techniques", "formats"],
  L: ["catalogs", "techniques", "formats", "references", "assets"],
  XL: ["catalogs", "techniques", "formats", "references", "assets", "hooks"],
};

export const sectionBlock = (s: Section) => `\n\n=== ${s.name.toUpperCase()} (${s.items} items): ${s.title} ===\n${s.text}`;

export function composeStatic(sections: Section[]): string {
  return PREAMBLE + sections.map(sectionBlock).join("") + "\n\n=== END OF LIBRARY ===\n";
}

export interface Built {
  sections: Section[];
  library: Library;
  packs: Record<string, string>;
}

export function buildAll(): Built {
  const library: Library = { styles: {}, techniques: [], formats: [], hookFormulas: [], refs: {}, assets: [], hooks: {} };
  const peta = readPeta();
  const kamus = readKamus();
  const fam = new Map(kamus.map((k) => [k.id, { family: k.keluarga }]));
  const objectIds: Record<string, Set<string>> = {};
  const catalogs = catalogsSection(objectIds, library.styles, fam);
  // Deny lists only keep A/B techniques once those are known.
  const techniques = techniquesSection(kamus, peta, objectIds, library.techniques);
  const ab = new Set(library.techniques.map((t) => t.id));
  for (const s of Object.values(library.styles)) {
    s.deny = s.deny.filter((d) => ab.has(d));
    s.prefer = s.prefer.filter((p) => ab.has(p));
  }
  const sections = [catalogs, techniques, formatsSection(library), refsSection(library), assetsSection(library), hooksSection(library)];
  const byName = new Map(sections.map((s) => [s.name, s]));
  const packs: Record<string, string> = {};
  for (const [name, list] of Object.entries(PACKS)) packs[name] = composeStatic(list.map((n) => byName.get(n)!));
  return { sections, library, packs };
}

function manifestOf(b: Built, previous: Json | null) {
  const cpt = charsPerToken();
  return {
    version: 1,
    note: "Static library packs. Hashes are sha256 of the UTF-8 text; tokens are estimated as chars / calibration.charsPerToken.",
    calibration: (previous?.calibration as Json | undefined) ?? { charsPerToken: cpt, from: "default" },
    order: ["static library (this pack)", "workspace memory", "job"],
    sections: b.sections.map((s) => ({ name: s.name, items: s.items, chars: s.text.length, tokensEst: Math.round(s.text.length / cpt), sha256: sha(s.text) })),
    packs: Object.fromEntries(
      Object.entries(b.packs).map(([n, text]) => [
        n,
        {
          sections: PACKS[n],
          chars: text.length,
          bytes: Buffer.byteLength(text, "utf8"),
          tokensEst: Math.round(text.length / cpt),
          sha256: sha(text),
        },
      ]),
    ),
    ...(previous?.tokensMeasured ? { tokensMeasured: previous.tokensMeasured } : {}),
    library: { styles: Object.keys(b.library.styles).length, techniques: b.library.techniques.length, formats: b.library.formats.length, hookFormulas: b.library.hookFormulas.length, refs: Object.keys(b.library.refs).length, assets: b.library.assets.length, hooks: Object.keys(b.library.hooks).length },
  };
}

export const OUT = join(ROOT, "packs/out");
export const MANIFEST = join(ROOT, "packs/manifest.json");

if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, "/")}` || process.argv[1]?.endsWith("build.ts")) {
  const t0 = Date.now();
  const a = buildAll();
  if (process.argv.includes("--check")) {
    const b = buildAll();
    const diff = Object.keys(a.packs).filter((k) => sha(a.packs[k]!) !== sha(b.packs[k]!));
    for (const k of Object.keys(a.packs)) console.log(`${k}: ${sha(a.packs[k]!).slice(0, 16)} ${sha(b.packs[k]!).slice(0, 16)}`);
    if (diff.length) {
      console.error(`hash differs: ${diff.join(", ")}`);
      process.exit(1);
    }
    console.log("deterministic: two builds, same hashes");
  }
  mkdirSync(OUT, { recursive: true });
  for (const [n, text] of Object.entries(a.packs)) writeFileSync(join(OUT, `${n}.txt`), text);
  writeFileSync(join(OUT, "library.json"), JSON.stringify(a.library));
  for (const s of a.sections) writeFileSync(join(OUT, `section-${s.name}.txt`), s.text);
  const prev = existsSync(MANIFEST) ? (JSON.parse(readFileSync(MANIFEST, "utf8")) as Json) : null;
  const m = manifestOf(a, prev);
  writeFileSync(MANIFEST, JSON.stringify(m, null, 2) + "\n");
  for (const s of m.sections) console.log(`section ${s.name.padEnd(11)} ${String(s.items).padStart(6)} items ${String(s.tokensEst).padStart(9)} tok`);
  for (const [n, p] of Object.entries(m.packs)) console.log(`pack ${n.padEnd(3)} ${String(p.tokensEst).padStart(9)} tok  ${(p.bytes / 1e6).toFixed(2)} MB  ${p.sha256.slice(0, 16)}`);
  console.log(`built in ${Date.now() - t0} ms -> packs/out/, packs/manifest.json`);
}
