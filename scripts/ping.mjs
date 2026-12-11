// Smoke test: one small Savant call with a flat JSON schema.
// Prints model, timing and token usage. Never prints the key.
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const envPath = join(root, ".env");
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}

const key = process.env.SUBQ_API_KEY;
const base = process.env.SUBQ_BASE_URL || "https://api.subq.ai/v1";
const model = process.env.SUBQ_MODEL || "subq-savant-1.4";
if (!key) {
  console.error("SUBQ_API_KEY is empty. Paste it into .env first.");
  process.exit(1);
}

const schema = {
  type: "object",
  additionalProperties: false,
  required: ["pick", "ref"],
  properties: {
    pick: { type: "string", enum: ["punch-in", "dissolve", "j-cut"] },
    ref: { type: "string" },
  },
};

const body = {
  model,
  reasoning_effort: "low",
  messages: [
    {
      role: "system",
      content:
        "You pick one id from a catalog. Catalog: punch-in (cut closer on the key word, ref kamus:push-in-punch), dissolve (soft join between two takes, ref kamus:dissolve), j-cut (next audio starts before the picture, ref kamus:j-cut). Answer with JSON only.",
    },
    { role: "user", content: 'Sentence: "And that one change doubled my sales." Pick the technique.' },
  ],
  response_format: { type: "json_schema", json_schema: { name: "pick", strict: true, schema } },
};

const t0 = Date.now();
const res = await fetch(`${base}/chat/completions`, {
  method: "POST",
  headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
  body: JSON.stringify(body),
});
const ms = Date.now() - t0;
const text = await res.text();
if (!res.ok) {
  console.error(`HTTP ${res.status} after ${ms} ms`);
  console.error(text.slice(0, 600));
  process.exit(1);
}
const json = JSON.parse(text);
console.log(JSON.stringify({ model: json.model, ms, usage: json.usage, answer: json.choices?.[0]?.message?.content }, null, 2));
