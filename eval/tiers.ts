// The four context sizes of the ablation. The job text is byte-identical across sizes; only the library
// and the workspace memory change. 32k gets a keyword-filtered library and the last 8 videos of memory
// (every planted preference is older than that); 200k and up get the full 30-video history. "32k+rules" is
// the 32k input plus the client rules extracted once from the full comment history (src/rules/extract.ts):
// it measures whether a small context with explicit rules follows the client like a large one.
import type { Library } from "../src/library.ts";
import { craftText, fitPack, packText, withCraft } from "../src/prompt.ts";
import { filterPack } from "../packs/filter.ts";
import { renderRules } from "../src/rules/extract.ts";
import { renderMemory, VIDEOS, workspaceRules } from "./workspace.ts";
import type { EvalCase } from "./cases.ts";

// "200k+craft" is the 200k input with the craft foundation (src/prompt.ts craftText) placed before the catalogs.
export const TIERS = ["32k", "32k+rules", "200k", "200k+craft", "2M", "3.5M"] as const;
export type Tier = (typeof TIERS)[number];

export interface TierInput {
  tier: Tier;
  library: string;
  memory: string;
  /** How the library was made, for the results table. */
  pack: string;
}

/** The client rules block a "+rules" tier adds after the memory. */
export function rulesBlock(lib: Library): string {
  const rules = workspaceRules(lib.techniques.map((t) => t.id)).rules;
  return `Client rules (extracted from all ${VIDEOS.length} client comments; binding on every video):\n${renderRules(rules)}`;
}

export function tierInput(tier: Tier, c: EvalCase, lib: Library): TierInput {
  switch (tier) {
    case "32k":
    case "32k+rules":
      return {
        tier,
        library: filterPack(packText("XL"), { style: c.style, query: c.text, tokens: 26_000, deny: lib.styles[c.style]?.deny, formats: [c.style.startsWith("faceless") ? "faceless" : "talking-head"] }),
        memory: tier === "32k" ? renderMemory(8) : `${renderMemory(8)}\n\n${rulesBlock(lib)}`,
        pack: tier === "32k" ? "keyword filter of XL" : "keyword filter of XL + client rules",
      };
    case "200k":
      // Pack S is JSON (~2.95 chars/token) and references follow it, so this cut runs near 3.3.
      return { tier, library: fitPack(packText("L"), 195_000, 3.3), memory: renderMemory(), pack: "L cut to 200k" };
    case "200k+craft":
      return { tier, library: withCraft(fitPack(packText("L"), 195_000, 3.3), craftText()), memory: renderMemory(), pack: "craft foundation + L cut to 200k" };
    case "2M":
      return { tier, library: fitPack(packText("L"), 2_000_000), memory: renderMemory(), pack: "L cut to 2M" };
    case "3.5M":
      return { tier, library: fitPack(packText("XL"), 3_500_000), memory: renderMemory(), pack: "XL cut to 3.5M" };
  }
}
