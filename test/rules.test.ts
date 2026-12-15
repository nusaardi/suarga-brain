import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { checkRuleAnswer, rulesFromAnswer, t6Job, T6_SCHEMA, type RuleAnswer } from "../src/contracts/t6-rules.ts";
import type { EditPlan, Pick } from "../src/contracts/t1-plan.ts";
import { ROOT } from "../src/env.ts";
import { validate } from "../src/schema.ts";
import { checkRules, rulesFollowed } from "../src/rules/check.ts";
import { extractRules, renderRules, ruleId } from "../src/rules/extract.ts";
import { memoryCompliance, PLANTED_RULES, VIDEOS, workspaceRules } from "../eval/workspace.ts";
import { c01, cases, lib } from "./helpers.ts";

const pick = (p: Partial<Pick>): Pick => ({ word_i: 0, kind: "object", id: "x", text: "", ref: "", why: "", ...p }) as Pick;
const plan = (picks: Pick[]): EditPlan => ({ picks, memory_used: [] }) as unknown as EditPlan;

test("rules: the workspace history yields exactly the four planted rules", () => {
  const ex = workspaceRules(lib.techniques.map((t) => t.id));
  const got = ex.rules.map(({ source: _s, ...r }) => r);
  assert.deepEqual(
    got.sort((a, b) => ruleId(a).localeCompare(ruleId(b))),
    PLANTED_RULES.map(({ id: _i, source: _s, ...r }) => r).sort((a, b) => ruleId(a).localeCompare(ruleId(b))),
  );
  for (const r of ex.rules) assert.ok(VIDEOS.some((v) => v.comment === r.source));
  assert.ok(ex.ignored.includes("Approved as is.") && ex.ignored.includes("Captions are perfect this time."));
  assert.ok(ex.unparsed.includes("Trim the pause after the hook."));
  assert.equal(new Set(ex.unparsed).size, ex.unparsed.length);
  assert.equal(ex.rules.length + ex.unparsed.length + ex.ignored.length > 4, true);
});

test("rules: patterns, negation, number words, Indonesian and later overrides", () => {
  const ex = extractRules(
    [
      "Keep it to five words max.",
      "Actually three words max from now on.",
      "Please never put the word cheap on screen.",
      "Every time I say Nova, the name Nova must be on screen.",
      "No flash frames.",
      "Turn off the captions.",
      "At least 2 seconds between cuts please.",
      "Jangan pakai slow-push-in lagi.",
      "Maksimal empat kata di layar.",
      "Flash frames look great here.",
    ],
    { techniques: ["slow-push-in", "flash-frame"] },
  );
  const ids = ex.rules.map(ruleId).sort();
  assert.deepEqual(ids, ["banned-word-cheap", "caption-off", "max-words-4", "min-gap-2s", "must-show-nova", "no-flash-frame", "no-slow-push-in"].sort());
  assert.ok(!ex.unparsed.includes("Flash frames look great here."), "praise of flash frames is not a rule and not direction");
  assert.match(renderRules(ex.rules), /at most 4 words/);
  assert.deepEqual(extractRules(["Showing guaranteed on screen is fine."]).rules, [], "positive mention of a word is not a ban");
});

test("rules: checkRules covers every kind", () => {
  const words = c01.words;
  const spoken = words[0]!.word;
  const p = plan([
    pick({ word_i: 0, text: `${spoken} big bold claim here` }),
    pick({ word_i: 1, kind: "technique", id: "flash-frame" }),
    pick({ word_i: 1, kind: "technique", id: "caption-kinetik" }),
  ]);
  const res = checkRules(
    p,
    [
      { check: "max_words", n: 3 },
      { check: "must_show", word: spoken },
      { check: "banned_word", word: spoken },
      { check: "no_flash" },
      { check: "no_technique", technique: "caption-kinetik" },
      { check: "caption_off" },
      { check: "min_gap", seconds: 60 },
      { check: "must_show", word: "zzzunspoken" },
    ],
    words,
  );
  const ok = Object.fromEntries(res.map((r) => [r.id, [r.applies, r.ok]]));
  assert.deepEqual(ok[`max-words-3`], [true, false]);
  assert.deepEqual(ok[res[1]!.id], [true, true]);
  assert.deepEqual(ok[res[2]!.id], [true, false]);
  assert.deepEqual(ok["no-flash-frame"], [true, false]);
  assert.deepEqual(ok["no-caption-kinetik"], [true, false]);
  assert.deepEqual(ok["caption-off"], [true, false]);
  assert.deepEqual(ok["min-gap-60s"], [true, false]);
  assert.deepEqual(ok["must-show-zzzunspoken"], [false, false]);
  assert.equal(rulesFollowed(res), false);
  assert.equal(rulesFollowed(checkRules(plan([pick({ text: "ok" })]), [{ check: "max_words", n: 3 }], words)), true);
});

test("rules: memoryCompliance matches the prefs stored by the eval runs", (t) => {
  const dir = join(ROOT, "runs/eval");
  const rowsFile = join(dir, "subq-savant-1.4.jsonl");
  const plansFile = join(dir, "subq-savant-1.4-plans.jsonl");
  if (!existsSync(rowsFile) || !existsSync(plansFile)) return t.skip("no stored eval runs");
  const lines = (f: string) => readFileSync(f, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const rows = lines(rowsFile);
  const plans = lines(plansFile);
  assert.equal(rows.length, plans.length);
  let compared = 0;
  rows.forEach((row, i) => {
    const pl = plans[i];
    assert.equal(pl.case, row.case);
    if (!pl.plan) return;
    const c = cases.find((x) => x.id === row.case)!;
    assert.deepEqual(memoryCompliance(pl.plan, c.words), row.prefs, `${row.case} ${row.tier}`);
    compared++;
  });
  assert.ok(compared > 50);
});

test("T6: schema, checker and rules from the answer", () => {
  const comments = ["Three words max.", "Thumbnail brighter.", "Never use slow push-ins."];
  assert.match(t6Job(comments), /^Comments.*\n1\. Three words max\./);
  const answer: RuleAnswer = {
    rules: [
      { comment: 1, check: "max_words", word: "", number: 3, technique: "", why: "short text" },
      { comment: 2, check: "none", word: "", number: 0, technique: "", why: "one-off" },
      { comment: 3, check: "no_technique", word: "", number: 0, technique: "slow-push-in", why: "dislike" },
    ],
  };
  assert.deepEqual(validate(T6_SCHEMA, answer), []);
  assert.deepEqual(checkRuleAnswer(answer, comments, ["slow-push-in"]), []);
  assert.deepEqual(rulesFromAnswer(answer, comments).map(ruleId), ["max-words-3", "no-slow-push-in"]);
  const bad: RuleAnswer = { rules: [{ comment: 4, check: "must_show", word: "two words", number: 0, technique: "", why: "" }, { comment: 1, check: "no_technique", word: "", number: 0, technique: "nope", why: "" }] };
  const errs = checkRuleAnswer(bad, comments, ["slow-push-in"]);
  assert.ok(errs.some((e) => /comment 4 does not exist/.test(e)));
  assert.ok(errs.some((e) => /"nope" is not a technique id/.test(e)));
  assert.ok(errs.some((e) => /comment 2 has no item/.test(e)));
});
