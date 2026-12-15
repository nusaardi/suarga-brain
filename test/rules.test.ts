// Client rules: extraction from comments, the plan checker, and the T6 contract. No library and no model.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkT6, T6_SCHEMA, toT6, type T6Output } from "../src/contracts/t6-rules.ts";
import type { EditPlan, Pick } from "../src/contracts/t1-plan.ts";
import { checkRules, ruleErrors } from "../src/rules/check.ts";
import { extractRules, parseNumber, rulesInSentence, sentencesOf } from "../src/rules/extract.ts";
import { ruleLine, RULE_KINDS, type ClientRule } from "../src/rules/types.ts";
import { validate } from "../src/schema.ts";
import { wordsFromText } from "../src/transcript.ts";
import { loadCases } from "../eval/cases.ts";
import { clientComments, memoryCompliance, VIDEOS } from "../eval/workspace.ts";

const brief = (rs: ClientRule[]) => rs.map((r) => `${r.kind}${r.n !== undefined ? ` ${r.n}` : ""}${r.word ? ` ${r.word}` : ""}@${r.source.video ?? "-"}`);

test("extract: the four planted Lumen rules, nothing from the filler comments", () => {
  const rules = extractRules(clientComments());
  assert.deepEqual(brief(rules), ["must_show lumen@2", "no_flash@3", "banned_word guaranteed@5", "max_words 3@8"]);
  assert.equal(rules[2]!.source.quote, "Legal says we can never show the word guaranteed on screen.");
  // The 32k tier only sees the last 8 videos: no rule survives.
  assert.deepEqual(extractRules(clientComments(8)), []);
  // "Captions are perfect this time." is praise, not caption_off.
  assert.ok(VIDEOS.some((v) => v.comment.startsWith("Captions are perfect")));
});

test("extract: each kind from plain phrasings, numbers in words or digits", () => {
  const one = (s: string) => brief(rulesInSentence(s, 1).rules);
  assert.deepEqual(one("No more than 4 words on screen, please."), ["max_words 4@1"]);
  assert.deepEqual(one("Keep titles to five words max."), ["max_words 5@1"]);
  assert.deepEqual(one("Always put Acme on screen when I say it."), ["must_show acme@1"]);
  assert.deepEqual(one('The word "free" stays off screen.'), ["banned_word free@1"]);
  assert.deepEqual(one('Never "cheap" on screen.'), ["banned_word cheap@1"]);
  assert.deepEqual(one("Please, no strobe effects."), ["no_flash@1"]);
  assert.deepEqual(one("Give me at least 3 seconds between effects."), ["min_gap 3@1"]);
  assert.deepEqual(one("One effect every two seconds is plenty."), ["min_gap 2@1"]);
  assert.deepEqual(one("Space the graphics out, 2.5 seconds or so."), ["min_gap 2.5@1"]);
  assert.deepEqual(one("Turn off the captions for this channel."), ["caption_off@1"]);
  assert.deepEqual(one("Subtitles off from now on."), ["caption_off@1"]);
  // Not rules: one-off notes, the logo, praise, numbers out of bounds.
  for (const s of ["Trim the pause after the hook.", "The logo has to be on screen.", "Captions are perfect this time.", "Keep it to 40 words on screen.", "Music slightly loud under the voice.", "It has to be on screen."])
    assert.deepEqual(one(s), [], s);
  assert.equal(parseNumber("half a"), 0.5);
  assert.equal(parseNumber("a"), 1);
  assert.equal(parseNumber("many"), null);
  assert.deepEqual(sentencesOf("One. Two!\nThree? "), ["One.", "Two!", "Three?"]);
});

test("extract: a later comment replaces or lifts a rule", () => {
  const rules = extractRules([
    { video: 1, text: "Keep every on-screen text to three words max. No flash frames." },
    { video: 2, text: "Actually five words on screen max is fine." },
    { video: 3, text: "No captions on this one. Never show the word guaranteed." },
    { video: 4, text: "Flash frames are fine again. Bring the captions back." },
    { video: 5, text: "Hmm, the word guaranteed is banned, still." },
  ]);
  assert.deepEqual(brief(rules), ["max_words 5@2", "banned_word guaranteed@5"]);
  // Without video numbers the quote still names the source.
  assert.deepEqual(extractRules([{ text: "Never use flash frames." }]), [{ kind: "no_flash", source: { quote: "Never use flash frames." } }]);
});

const pick = (word_i: number, end_i: number, id: string, text = "", kind: Pick["kind"] = "object"): Pick => ({ word_i, end_i, kind, id, text, ref: "" });
const plan = (picks: Pick[]): EditPlan => ({ style: "kallaway", format_id: "x", hook_formula: "", memory_used: [], picks });

test("check: every kind, and the same verdicts as the eval's memory score", () => {
  const words = wordsFromText("Lumen plans your week. Results are guaranteed if you start today, so start now.", 3);
  const rules: ClientRule[] = [
    { kind: "max_words", n: 3, source: { quote: "" } },
    { kind: "must_show", word: "lumen", source: { quote: "" } },
    { kind: "banned_word", word: "guaranteed", source: { quote: "" } },
    { kind: "no_flash", source: { quote: "" } },
    { kind: "min_gap", n: 2, source: { quote: "" } },
    { kind: "caption_off", source: { quote: "" } },
  ];
  const good = plan([pick(0, 0, "judul", "Lumen"), pick(0, 0, "slow-push-in", "", "technique"), pick(6, 7, "kata-besar", "Results"), pick(12, 13, "angka-besar", "start now")]);
  const r = checkRules(good, words, rules);
  assert.deepEqual(r.map((x) => [x.rule.kind, x.applies, x.ok]), [["max_words", true, true], ["must_show", true, true], ["banned_word", true, true], ["no_flash", true, true], ["min_gap", true, true], ["caption_off", true, true]]);
  assert.deepEqual(ruleErrors(r), []);

  const bad = plan([pick(0, 4, "judul", "Lumen plans your week"), pick(1, 1, "flash-frame", "", "technique"), pick(6, 7, "kata-besar", "are guaranteed"), pick(7, 7, "captions"), pick(14, 14, "panah"), pick(99, 99, "panah")]);
  const b = checkRules(bad, words, rules);
  assert.deepEqual(b.map((x) => [x.rule.kind, x.ok, x.picks]), [["max_words", false, [1]], ["must_show", true, []], ["banned_word", false, [3]], ["no_flash", false, [2]], ["min_gap", false, [2, 4]], ["caption_off", false, [4]]]);
  const e = ruleErrors(b).join("\n");
  assert.match(e, /client rule max_words 3: every on-screen text has at most 3 words: broken \(1 of 2 texts over 3 words; picks 1\)/);
  assert.match(e, /min_gap 2: .*tightest gap/);
  assert.equal(ruleErrors(b).length, 5);

  const hidden = checkRules(plan([pick(2, 3, "judul", "your week")]), words, rules);
  assert.equal(hidden[1]!.ok, false);
  assert.match(hidden[1]!.detail, /spoken but never shown/);
  assert.equal(hidden[4]!.applies, false, "one moment: min_gap cannot apply");
  // Not spoken: must_show does not apply.
  const silent = checkRules(good, wordsFromText("Plan your week.", 1), [rules[1]!]);
  assert.deepEqual([silent[0]!.applies, silent[0]!.ok], [false, true]);

  // Same verdicts as eval/workspace.ts memoryCompliance on the planted rules, for every eval transcript. Where
  // they differ on purpose: no_flash always applies, and a ban applies as soon as the word is shown, spoken or not.
  const planted = extractRules(clientComments());
  for (const c of loadCases()) {
    for (const p of [good, bad]) {
      const mine = checkRules(p, c.words, planted);
      const theirs = Object.fromEntries(memoryCompliance(p, c.words).map((x) => [x.id, x]));
      const ids = ["brand-on-screen", "no-flash-frame", "no-guaranteed-on-screen", "text-max-3-words"];
      assert.deepEqual(mine.map((x) => x.ok), ids.map((id) => theirs[id]!.ok), c.id);
      assert.deepEqual([mine[0]!.applies, mine[3]!.applies], [theirs[ids[0]!]!.applies, theirs[ids[3]!]!.applies], c.id);
      assert.equal(mine[2]!.applies, theirs[ids[2]!]!.applies || !theirs[ids[2]!]!.ok, c.id);
    }
  }
});

test("T6: the code rules pass their own checker; invented quotes, bad numbers and doubles fail", () => {
  const comments = clientComments();
  const rules = extractRules(comments);
  const t6 = toT6(rules);
  assert.deepEqual(validate(T6_SCHEMA, t6), []);
  const ok = checkT6(t6, comments);
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.rules, rules);
  assert.deepEqual(checkT6({ rules: [] }, comments), { ok: true, errors: [], warnings: [], rules: [] });

  const r0 = t6.rules[0]!;
  const bad: T6Output = {
    rules: [
      { ...r0, quote: "Always show Lumen in gold." },
      { ...r0, video: 99 },
      { kind: "max_words", n: 40, word: "", video: 8, quote: t6.rules[3]!.quote },
      { kind: "min_gap", n: 0.1, word: "", video: 8, quote: t6.rules[3]!.quote },
      { kind: "banned_word", n: 0, word: "free", video: 5, quote: t6.rules[2]!.quote },
      { kind: "banned_word", n: 0, word: "two words", video: 5, quote: t6.rules[2]!.quote },
      { ...t6.rules[1]!, n: 2, word: "flash" },
      { ...t6.rules[1]! },
      { kind: "glitch" as never, n: 0, word: "", video: 3, quote: "x" },
      { ...r0, quote: "  " },
    ],
  };
  const c = checkT6(bad, comments);
  assert.equal(c.ok, false);
  assert.deepEqual(c.rules, []);
  const e = c.errors.join("\n");
  assert.match(e, /rule 1 \(must_show\): the quote is not in the comment on video 2/);
  assert.match(e, /rule 2 \(must_show\): video 99 has no comment/);
  assert.match(e, /rule 3 \(max_words\): n 40 must be a whole number from 1 to 12/);
  assert.match(e, /rule 4 \(min_gap\): n 0.1 must be a number from 0.5 to 30/);
  assert.match(e, /rule 5 \(banned_word\): word "free" is not in its quote/);
  assert.match(e, /rule 6 \(banned_word\): word must be one word/);
  assert.match(e, /rule 8 \(no_flash\): same rule as rule 7/);
  assert.match(e, /rule 9 \(glitch\): kind must be one of/);
  assert.match(e, /rule 10 \(must_show\): quote is empty/);
  assert.match(c.warnings.join("\n"), /rule 7 \(no_flash\): n 2 ignored.*\n.*rule 7 \(no_flash\): word "flash" ignored/);
  // Comments without video numbers: the quote only has to be somewhere in them.
  const loose = checkT6({ rules: [{ kind: "no_flash", n: 0, word: "", video: 0, quote: "never use flash frames." }] }, [{ text: "Please. Never use  flash frames." }]);
  assert.deepEqual([loose.ok, loose.rules], [true, [{ kind: "no_flash", source: { quote: "never use flash frames." } }]]);
  assert.equal(checkT6({ rules: [{ kind: "no_flash", n: 0, word: "", video: 0, quote: "made up" }] }, [{ text: "Please." }]).errors[0], "rule 1 (no_flash): the quote is not in the comments");
  assert.equal(RULE_KINDS.length, 6);
  assert.equal(ruleLine({ kind: "caption_off", source: { quote: "" } }), "caption_off: no running captions");
});
