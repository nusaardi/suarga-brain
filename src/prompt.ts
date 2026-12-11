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
