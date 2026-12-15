// Token counts of the stored Savant plans as T1 JSON vs t1-compact, with the real Qwen tokenizer, plus the
// size of each style's compact prompt catalog. Offline: reads runs/eval/*-plans.jsonl and tokenizer.json.
//   node scripts/compact-tokens.ts [--tokenizer path/to/tokenizer.json]   (or QWEN_TOKENIZER=...)
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { findTokenizer } from "../src/bpe.ts";
import { compactCatalog, compactLibrary } from "../src/compact-prompt.ts";
import { serializeCompact } from "../src/contracts/t1-compact.ts";
import type { EditPlan } from "../src/contracts/t1-plan.ts";
import { ROOT } from "../src/env.ts";
import { loadLibrary } from "../src/library.ts";

const { path, tokenizer } = findTokenizer();
if (!tokenizer) {
  console.error(
    `No tokenizer at ${path}.\n` +
      "Put the model's tokenizer.json there, or pass --tokenizer <path> or set QWEN_TOKENIZER (for example the file from the Qwen3-4B repository).",
  );
  process.exit(1);
}

const dir = join(ROOT, "runs/eval");
const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith("-plans.jsonl")) : [];
const plans: EditPlan[] = files.flatMap((f) =>
  readFileSync(join(dir, f), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => (JSON.parse(l) as { plan: EditPlan | null }).plan)
    .filter((p): p is EditPlan => !!p?.picks),
);
if (!plans.length) {
  console.error(`No stored plans in ${dir} (*-plans.jsonl): run the eval first.`);
  process.exit(1);
}

const sum = { json: 0, jsonLean: 0, compact: 0, picks: 0 };
for (const p of plans) {
  sum.json += tokenizer.count(JSON.stringify(p));
  sum.jsonLean += tokenizer.count(JSON.stringify({ ...p, picks: p.picks.map(({ why: _w, ...x }) => x) }));
  sum.compact += tokenizer.count(serializeCompact(p));
  sum.picks += p.picks.length;
}
const n = plans.length;
const per = (x: number) => (x / n).toFixed(0);
console.log(`tokenizer ${path} (${tokenizer.vocabSize.toLocaleString("en-US")} tokens)`);
console.log(`${n} stored plans from ${files.join(", ")}, ${sum.picks} picks`);
console.log(`| form | tokens (sum) | per plan | per pick | vs compact |`);
console.log(`|---|---|---|---|---|`);
for (const [name, v] of [["T1 JSON with why", sum.json], ["T1 JSON without why", sum.jsonLean], ["t1-compact", sum.compact]] as const)
  console.log(`| ${name} | ${v.toLocaleString("en-US")} | ${per(v)} | ${(v / sum.picks).toFixed(1)} | ${(v / sum.compact).toFixed(2)}x |`);

const lib = loadLibrary();
const pack = compactLibrary();
console.log("\ncompact prompt catalog per style (system message):");
for (const style of Object.keys(lib.styles)) {
  const c = compactCatalog(lib, style, pack);
  console.log(`- ${style}: ${c.text.length.toLocaleString("en-US")} chars, ${tokenizer.count(c.text).toLocaleString("en-US")} tokens`);
}
