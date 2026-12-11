// The four context sizes of the ablation. The job text is byte-identical across sizes; only the library
// and the workspace memory change. 32k gets a keyword-filtered library and the last 8 videos of memory
// (every planted preference is older than that); 200k and up get the full 30-video history.
import type { Library } from "../src/library.ts";
import { fitPack, packText } from "../src/prompt.ts";
import { filterPack } from "../packs/filter.ts";
import { renderMemory } from "./workspace.ts";
import type { EvalCase } from "./cases.ts";

export const TIERS = ["32k", "200k", "2M", "3.5M"] as const;
export type Tier = (typeof TIERS)[number];

export interface TierInput {
  tier: Tier;
  library: string;
  memory: string;
  /** How the library was made, for the results table. */
  pack: string;
}

export function tierInput(tier: Tier, c: EvalCase, lib: Library): TierInput {
  switch (tier) {
    case "32k":
      return {
        tier,
        library: filterPack(packText("XL"), { style: c.style, query: c.text, tokens: 26_000, deny: lib.styles[c.style]?.deny, formats: [c.style.startsWith("faceless") ? "faceless" : "talking-head"] }),
        memory: renderMemory(8),
        pack: "keyword filter of XL",
      };
    case "200k":
      // Pack S is JSON (~2.95 chars/token) and references follow it, so this cut runs near 3.3.
      return { tier, library: fitPack(packText("L"), 195_000, 3.3), memory: renderMemory(), pack: "L cut to 200k" };
    case "2M":
      return { tier, library: fitPack(packText("L"), 2_000_000), memory: renderMemory(), pack: "L cut to 2M" };
    case "3.5M":
      return { tier, library: fitPack(packText("XL"), 3_500_000), memory: renderMemory(), pack: "XL cut to 3.5M" };
  }
}
