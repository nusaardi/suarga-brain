// The layered cut sheet (lanes + music): schema, instructions and the camera/cut table. Needs no library.
import assert from "node:assert/strict";
import { test } from "node:test";
import { LANES, LAYERED_STYLES, SOUND_KINDS, T1_LAYERED_INSTRUCTIONS, T1_LAYERED_SCHEMA, T1_SCHEMA } from "../src/contracts/t1-plan.ts";
import { MICRO_MOVES, movesFor, movesText } from "../src/micro.ts";
import { validate, wireSchema } from "../src/schema.ts";

const pick = (o: Record<string, unknown>) => ({ lane: "graphic", word_i: 0, end_i: 2, kind: "object", id: "x", text: "", ref: "", why: "", ask: "", from: "", ...o });
const plan = (picks: unknown[]) => ({ style: "kallaway", format_id: "f", hook_formula: "", picks, memory_used: [], music: { id: "", why: "" } });

test("layered schema: all five lanes and music pass; the single-lane schema is untouched", () => {
  const layered = plan([
    pick({}),
    pick({ lane: "camera", kind: "technique", id: "punch-in" }),
    pick({ lane: "cut", kind: "technique", id: "whip-blur", end_i: 0 }),
    pick({ lane: "picture", id: "picture", ask: "coffee cup", from: "web" }),
    pick({ lane: "sound", id: "whoosh", end_i: 0 }),
  ]);
  assert.deepEqual(validate(T1_LAYERED_SCHEMA, layered), []);
  assert.match(validate(T1_LAYERED_SCHEMA, plan([pick({ lane: "voice" })])).join("\n"), /lane/);
  assert.match(validate(T1_LAYERED_SCHEMA, { ...layered, music: undefined }).join("\n"), /music/);
  const item = (T1_SCHEMA.properties!.picks!.items!.properties ?? {}) as Record<string, unknown>;
  assert.equal("lane" in item, false);
  assert.equal(T1_SCHEMA.properties!.picks!.maxItems, 80);
  assert.equal(T1_LAYERED_SCHEMA.properties!.picks!.maxItems, 160);
  // Strict structured output: every property is required, and the wire form keeps the lane enum.
  const li = T1_LAYERED_SCHEMA.properties!.picks!.items!;
  assert.deepEqual([...li.required!].sort(), Object.keys(li.properties!).sort());
  assert.deepEqual(wireSchema(T1_LAYERED_SCHEMA).properties!.picks!.items!.properties!.lane!.enum, [...LANES]);
});

test("instructions name every lane, every sound kind and each style's moves", () => {
  for (const l of LANES) assert.ok(T1_LAYERED_INSTRUCTIONS.includes(`lane "${l}"`), l);
  for (const k of SOUND_KINDS) assert.ok(T1_LAYERED_INSTRUCTIONS.includes(k), k);
  assert.ok(T1_LAYERED_INSTRUCTIONS.includes(movesText(LAYERED_STYLES)));
  assert.match(T1_LAYERED_INSTRUCTIONS, /- kallaway: camera punch-in, .*; cut flash-frame, whip-blur, push-transition/);
  assert.match(T1_LAYERED_INSTRUCTIONS, /- faceless: camera \(none\); cut \(none\)/);
});

test("micro moves: known styles only, and a style never gets a move it denies", () => {
  const known = new Set<string>(LAYERED_STYLES);
  for (const m of MICRO_MOVES) for (const s of m.styles) assert.ok(known.has(s), `${m.id}: ${s}`);
  assert.deepEqual(movesFor("podcast-minimal", "cut"), ["j-cut", "l-cut"]);
  assert.equal(movesFor("ali-abdaal", "cut").includes("whip-blur"), false);
  assert.equal(movesFor("kallaway", "cut").includes("dissolve"), false);
});
