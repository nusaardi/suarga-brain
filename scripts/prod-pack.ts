// Builds the one file Suarga production reads to plan an edit with the model (B: Savant in production):
//   pack    = the static library the model sees as the system message (pack L cut to 200k tokens, the eval's
//             "200k" size: 85% pass@1, ~138 s a plan). Identical bytes for every job, so the prefix is cached.
//   modes   = the T1 task text + the JSON schema to send (already in wire form), per mode (full, direct).
//   index   = the ids that pack shows, so the API checker accepts exactly what the model could see:
//             technique ids (+ which engine objects draw them per style), formats, hook formulas, reference
//             ids, and each style's deny/prefer technique lists.
// The pack text and the index come from the same build, so they cannot drift apart.
//
//   node scripts/prod-pack.ts [out]   (default packs/out/prod-200k.json; private: course material, never committed)
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { ROOT } from "../src/env.ts";
import { T1_LAYERED_INSTRUCTIONS, T1_LAYERED_INSTRUCTIONS_DIRECT, T1_LAYERED_SCHEMA } from "../src/contracts/t1-plan.ts";
import { loadLibrary } from "../src/library.ts";
import { fitPack, packText } from "../src/prompt.ts";
import { wireSchema } from "../src/schema.ts";
import { packScope } from "../src/scope.ts";
import { estimateTokens } from "../src/tokens.ts";

/** Bump when the bundle's shape changes; the API refuses a bundle it does not know. */
export const BUNDLE_VERSION = 1;
export const PROD_PACK_ID = "L-200k";

export function prodBundle() {
  const lib = loadLibrary();
  const pack = fitPack(packText("L"), 195_000, 3.3);
  const scope = packScope(pack);
  const sorted = (s: Iterable<string>) => [...s].sort();
  const techniqueIds = sorted(scope.techniques);
  const techniques: Record<string, { engine: Record<string, string[]> }> = {};
  // Every library technique (the checker tells "not a technique" from "not in this pack"); techniqueIds = in the pack.
  for (const t of lib.techniques) techniques[t.id] = { engine: t.engine };
  const styles: Record<string, { deny: string[]; prefer: string[] }> = {};
  for (const s of sorted(scope.styles)) {
    const info = lib.styles[s];
    if (info) styles[s] = { deny: [...info.deny], prefer: [...info.prefer] };
  }
  const sha256 = createHash("sha256").update(pack, "utf8").digest("hex");
  return {
    version: BUNDLE_VERSION,
    id: PROD_PACK_ID,
    sha256,
    chars: pack.length,
    tokens: estimateTokens(pack.length),
    pack,
    modes: {
      // The layered cut sheet (lanes, music): production plans every track, not only the graphic one.
      full: { instructions: T1_LAYERED_INSTRUCTIONS.trim(), schema: wireSchema(T1_LAYERED_SCHEMA) },
      direct: { instructions: T1_LAYERED_INSTRUCTIONS_DIRECT.trim(), schema: wireSchema(T1_LAYERED_SCHEMA) },
    },
    index: {
      techniqueIds,
      techniques,
      formats: sorted(scope.formats),
      hookFormulas: sorted(scope.hookFormulas),
      refs: sorted(scope.refs),
      styles,
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const out = resolve(process.argv[2] ?? join(ROOT, "packs/out/prod-200k.json"));
  const b = prodBundle();
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(b) + "\n");
  const n = (k: keyof typeof b.index) => (Array.isArray(b.index[k]) ? (b.index[k] as unknown[]).length : Object.keys(b.index[k]).length);
  console.log(
    `${out}\n  ${b.id} v${b.version} sha256 ${b.sha256.slice(0, 12)}  ${b.chars.toLocaleString("en")} chars ~${b.tokens.toLocaleString("en")} tokens\n` +
      `  techniques ${n("techniqueIds")}  formats ${n("formats")}  hook formulas ${n("hookFormulas")}  refs ${n("refs")}  styles ${Object.keys(b.index.styles).join(", ")}`,
  );
}
