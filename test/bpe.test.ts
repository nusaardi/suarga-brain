import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { findTokenizer, loadTokenizer, tokenizerFromJson, tokenizerPath } from "../src/bpe.ts";
import { ROOT } from "../src/env.ts";

const FIXTURE = join(ROOT, "test/fixtures/tokenizer-mini.json");
const tok = loadTokenizer(FIXTURE);
const json = JSON.parse(readFileSync(FIXTURE, "utf8"));
const id = (t: string) => json.model.vocab[t] as number;

test("bpe: merges, the Qwen split regex and added tokens", () => {
  assert.deepEqual(tok.encode("hello hello"), [id("hello"), id("Ġhello")]);
  assert.deepEqual(tok.encode("<|im_start|>hello"), [300, id("hello")]);
  assert.deepEqual(tok.encode("HELLO"), [id("H"), id("E"), id("L"), id("L"), id("O")]);
  assert.deepEqual(tok.encode("café"), [id("c"), id("a"), id("f"), id("Ã©")]);
  assert.equal(tok.count("2026"), 4, "digits split one by one");
  assert.deepEqual(tok.encode("a\n\nb"), [id("a"), id("Ċ"), id("Ċ"), id("b")]);
  assert.deepEqual(tok.encode("it's"), [id("i"), id("t"), id("'"), id("s")]);
  assert.equal(tok.count(""), 0);
  assert.equal(tok.vocabSize, 256 + 9 + 1);
});

test("bpe: NFC normalizer and merges given as pairs", () => {
  assert.deepEqual(tok.encode("cafe\u0301"), tok.encode("café"));
  const pairs = tokenizerFromJson({ ...json, model: { ...json.model, merges: json.model.merges.map((m: string) => m.split(" ")) } });
  for (const s of ["hello hello", "café <|im_start|> 2026\n"]) assert.deepEqual(pairs.encode(s), tok.encode(s));
});

test("bpe: tokenizer path from flag, env or default; missing file gives null", () => {
  assert.equal(tokenizerPath(["--tokenizer", "x.json"], {}), "x.json");
  assert.equal(tokenizerPath([], { QWEN_TOKENIZER: "y.json" }), "y.json");
  assert.match(tokenizerPath([], {}), /models[\\/]qwen[\\/]tokenizer\.json$/);
  assert.equal(findTokenizer(["--tokenizer", join(ROOT, "no-such-tokenizer.json")], {}).tokenizer, null);
  assert.ok(findTokenizer(["--tokenizer", FIXTURE], {}).tokenizer);
});
