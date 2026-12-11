// Token estimates without a tokenizer: characters / charsPerToken. The ratio is calibrated from real
// `prompt_tokens` (scripts/calibrate writes it into packs/manifest.json) and defaults to 3.6.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./env.ts";

let ratio: number | null = null;

export function charsPerToken(): number {
  if (ratio !== null) return ratio;
  ratio = 3.6;
  const p = join(ROOT, "packs", "manifest.json");
  if (existsSync(p)) {
    try {
      const m = JSON.parse(readFileSync(p, "utf8")) as { calibration?: { charsPerToken?: number } };
      if (m.calibration?.charsPerToken) ratio = m.calibration.charsPerToken;
    } catch {
      /* keep default */
    }
  }
  return ratio;
}

export const estimateTokens = (text: string | number): number =>
  Math.ceil((typeof text === "number" ? text : text.length) / charsPerToken());
