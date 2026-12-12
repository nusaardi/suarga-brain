// Message assembly. Byte order is fixed so the provider's prefix cache can reuse the library:
//   system = static library pack (identical bytes for every job that uses the pack)
//   user   = workspace memory, then task instructions, then the job
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./env.ts";
import type { Message } from "./model.ts";
import { charsPerToken } from "./tokens.ts";

export type PackName = "S" | "L" | "XL";

const cache = new Map<string, string>();
export function packText(name: PackName): string {
  let t = cache.get(name);
  if (t === undefined) {
    const path = join(ROOT, "packs/out", `${name}.txt`);
    try {
      t = readFileSync(path, "utf8");
    } catch {
      throw new Error(`packs/out/${name}.txt is missing: run \`npm run packs\` first`);
    }
    cache.set(name, t);
  }
  return t;
}

export const END_MARK = "\n\n=== END OF LIBRARY ===\n";

/**
 * The craft foundation (packs/out/craft.txt): editing, producing and content-creation principles mined from
 * 30 video courses plus what 10,671 labeled talking-head reels show about winners and losers. Private like
 * the library (course material), so it is not in the repo. Plain principles, no ids.
 */
export function craftText(): string {
  let t = cache.get("craft");
  if (t === undefined) {
    try {
      t = readFileSync(join(ROOT, "packs/out", "craft.txt"), "utf8");
    } catch {
      throw new Error("packs/out/craft.txt is missing: the 200k+craft size needs the private craft foundation");
    }
    cache.set("craft", t);
  }
  return t;
}

/** Put the craft foundation after the pack's header and before its first section, so every id section stays intact. */
export function withCraft(library: string, craft: string): string {
  const at = library.indexOf("\n=== CATALOGS (");
  if (at < 0) throw new Error("pack has no CATALOGS section to place the craft foundation before");
  const body = craft.trim().replace(/^=+ /gm, "");
  const head =
    "\n=== CRAFT FOUNDATION: editing, producing and content principles. Apply them when choosing; they are not ids, " +
    "so every id you output still comes from the sections below ===\n";
  return library.slice(0, at) + head + body + "\n" + library.slice(at);
}

/**
 * Cut a pack to about `tokens` tokens at a line boundary (each library item is one line), keeping the
 * end marker. Returns the text unchanged when it already fits. `cpt` overrides the calibrated
 * characters-per-token (JSON-heavy prefixes such as pack S run near 2.95).
 */
export function fitPack(text: string, tokens: number, cpt = charsPerToken()): string {
  const maxChars = Math.floor(tokens * cpt);
  if (text.length <= maxChars) return text;
  const cut = text.lastIndexOf("\n", maxChars - END_MARK.length);
  return text.slice(0, cut) + "\n\n=== LIBRARY TRUNCATED HERE ===" + END_MARK;
}

export interface PromptParts {
  library: string;
  memory?: string;
  instructions: string;
  job: string;
}

export function buildMessages(p: PromptParts): Message[] {
  const user = [
    p.memory ? `=== WORKSPACE MEMORY ===\n${p.memory.trim()}\n` : "",
    `=== TASK ===\n${p.instructions.trim()}\n`,
    `=== JOB ===\n${p.job.trim()}\n`,
  ]
    .filter(Boolean)
    .join("\n");
  return [
    { role: "system", content: p.library },
    { role: "user", content: user },
  ];
}
