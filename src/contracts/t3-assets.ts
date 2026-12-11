// T3, assets: one picture per sentence that names a thing, from web candidates (found by code, each with
// its source address) or from the asset library index in the pack.
import type { JsonSchema } from "../schema.ts";
import type { PackScope } from "../scope.ts";

export interface WebCandidate {
  id: string;
  kind: string;
  title: string;
  url: string;
}
export interface AssetPick {
  word_i: number;
  asset_id: string;
  source_url: string;
  why: string;
}
export interface AssetAnswer {
  picks: AssetPick[];
}

export const T3_SCHEMA: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["picks"],
  properties: {
    picks: {
      type: "array",
      maxItems: 40,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["word_i", "asset_id", "source_url", "why"],
        properties: {
          word_i: { type: "integer", minimum: 0 },
          asset_id: { type: "string", maxLength: 160 },
          source_url: { type: "string", maxLength: 500 },
          why: { type: "string", maxLength: 200 },
        },
      },
    },
  },
};

export const T3_INSTRUCTIONS = `
For each sentence that names a concrete thing, pick one picture: a WEB CANDIDATE from the JOB (asset_id = its
id, source_url = its url exactly) or an ASSET LIBRARY id from the pack (source_url = ""). word_i is the
index of the word that names the thing. Skip sentences with nothing to show.
`.trim();

export function checkAssets(a: AssetAnswer, scope: PackScope, web: WebCandidate[], wordCount: number): string[] {
  const errors: string[] = [];
  const byId = new Map(web.map((w) => [w.id, w]));
  a.picks.forEach((p, n) => {
    const at = `asset ${n + 1} (${p.asset_id})`;
    if (!Number.isInteger(p.word_i) || p.word_i < 0 || p.word_i >= wordCount) errors.push(`${at}: word_i ${p.word_i} is outside the transcript`);
    const w = byId.get(p.asset_id);
    if (w) {
      if (p.source_url !== w.url) errors.push(`${at}: source_url must be the candidate's url (${w.url})`);
    } else if (scope.assets.has(p.asset_id)) {
      if (p.source_url) errors.push(`${at}: library assets take source_url ""`);
    } else errors.push(`${at}: not a web candidate and not in the pack's asset library`);
  });
  return errors;
}
