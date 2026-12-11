import assert from "node:assert/strict";
import { test } from "node:test";
import { applyOps, checkAssets, checkHooks, checkPlan, checkTakes, type PatchOp } from "../src/contracts/index.ts";
import { fallbackPlan } from "../src/fallback.ts";
import { packText, fitPack } from "../src/prompt.ts";
import { packScope } from "../src/scope.ts";
import { c01, lib, scopeS } from "./helpers.ts";

const xl = packScope(fitPack(packText("XL"), 3_500_000));

test("T2 hooks: ids must exist, five distinct, line length capped", () => {
  const ids = [...xl.hooks].slice(0, 5);
  const ok = { picks: ids.map((hook_id) => ({ hook_id, adapted_line: "Most creators plan their week backwards.", why: "" })) };
  assert.deepEqual(checkHooks(ok, xl), []);
  const bad = { picks: [...ok.picks.slice(0, 3), { ...ok.picks[0]!, hook_id: "h99999" }, { ...ok.picks[0]!, adapted_line: "x".repeat(200) }] };
  const e = checkHooks(bad, xl).join("\n");
  assert.match(e, /h99999" is not in the pack/);
  assert.match(e, /picked twice/);
  assert.match(e, /200 characters/);
  assert.ok(checkHooks(ok, scopeS).length > 0, "pack S has no hooks");
});

test("T3 assets: library ids or web candidates with their exact source url", () => {
  const asset = [...xl.assets][0]!;
  const web = [{ id: "w1", kind: "photo", title: "desk", url: "https://example.org/desk.jpg" }];
  const ok = { picks: [{ word_i: 3, asset_id: asset, source_url: "", why: "" }, { word_i: 5, asset_id: "w1", source_url: "https://example.org/desk.jpg", why: "" }] };
  assert.deepEqual(checkAssets(ok, xl, web, 50), []);
  const bad = { picks: [{ word_i: 99, asset_id: "w1", source_url: "", why: "" }, { word_i: 1, asset_id: "made-up", source_url: "", why: "" }] };
  const e = checkAssets(bad, xl, web, 50).join("\n");
  assert.match(e, /outside the transcript/);
  assert.match(e, /must be the candidate's url/);
  assert.match(e, /not a web candidate/);
});

test("T4 revision: ops apply in order and the result goes through the plan checker", () => {
  const plan = fallbackPlan(lib, scopeS, c01.style, c01.words);
  const op = (o: Partial<PatchOp>): PatchOp => ({ op: "remove", pick_n: 0, id: "", word_i: -1, end_i: -1, text: "", knob: "", value: 0, ...o });
  const { revised, errors } = applyOps(plan, [op({ op: "remove", pick_n: 1 }), op({ op: "swap", pick_n: 2, id: "judul-stabilo" }), op({ op: "set_knob", knob: "tempo", value: -0.5 }), op({ op: "set_music", id: "calm-01" })]);
  assert.deepEqual(errors, []);
  assert.equal(revised.plan.picks.length, plan.picks.length - 1);
  assert.equal(revised.knobs.tempo, -0.5);
  assert.equal(revised.music, "calm-01");
  assert.ok(checkPlan(revised.plan, { lib, scope: scopeS, words: c01.words, style: c01.style }).ok);
  const bad = applyOps(plan, [op({ op: "swap", pick_n: 1, id: "fake-object" }), op({ op: "remove", pick_n: 999 })]);
  assert.match(bad.errors.join(), /pick 999 does not exist/);
  assert.ok(!checkPlan(bad.revised.plan, { lib, scope: scopeS, words: c01.words, style: c01.style }).ok);
});

test("T5 takes: exactly one take per group, take in its group, order is a permutation", () => {
  const groups = [
    { group: "g1", takes: [{ id: "a1", text: "" }, { id: "a2", text: "" }] },
    { group: "g2", takes: [{ id: "b1", text: "" }] },
  ];
  assert.deepEqual(checkTakes({ choices: [{ group: "g1", take: "a2", why: "" }, { group: "g2", take: "b1", why: "" }], order: ["g2", "g1"] }, groups), []);
  const e = checkTakes({ choices: [{ group: "g1", take: "b1", why: "" }, { group: "g1", take: "a1", why: "" }], order: ["g1", "g1"] }, groups).join("\n");
  assert.match(e, /take "b1" is not in group "g1"/);
  assert.match(e, /group "g1" has 2 takes/);
  assert.match(e, /group "g2" has 0 takes/);
  assert.match(e, /order repeats/);
});
