// Pembuat paket: rute teknik ke perender, mikro, referensi, musik dan gambar. Tanpa pustaka pribadi.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PACKS,
  engineMatches,
  microAllowed,
  microTwins,
  parseMusicCatalog,
  pictureLines,
  preferDrawn,
  refOrder,
  refTags,
  rendersFor,
  shotLine,
  type MicroTable,
} from "../packs/build.ts";
import { NO_TEMPLATE } from "../src/renderable.ts";
import type { TechniqueInfo } from "../src/library.ts";

const micro: MicroTable = {
  budget: { kallaway: 14, brooks: 8 },
  denied: { brooks: ["flash-frame"] },
  techniques: [
    { id: "punch-in", family: "KAMERA", class: "A", use: "", styles: ["kallaway", "brooks"], refs: ["kamus:push-in-punch"] },
    { id: "flash-frame", family: "SAMBUNGAN", class: "A", use: "", styles: ["kallaway", "brooks"] },
    { id: "highlight-sweep", family: "PENEKANAN", class: "A", use: "", styles: ["kallaway"], refs: ["kamus:highlight-the-word", "kamus:highlight-sweep"] },
  ],
};

const tech = (id: string, engine: Record<string, string[]> = {}): TechniqueInfo => ({ id, name: id, family: [], class: "A", status: "", engine, corpusTag: id });

test("engineMatches leaves out objects that have no render template", () => {
  const blocked = NO_TEMPLATE.kallaway![0]!;
  const ids = { kallaway: new Set([blocked, "angka-besar"]) };
  const out = engineMatches(`kallaway \`${blocked}\` \`angka-besar\`; brooks \`x\``, ids);
  assert.deepEqual(out, { kallaway: ["angka-besar"] });
});

test("microAllowed honours the style list and the table's denied list", () => {
  assert.equal(microAllowed(micro, "flash-frame", "kallaway"), true);
  assert.equal(microAllowed(micro, "flash-frame", "brooks"), false);
  assert.equal(microAllowed(micro, "highlight-sweep", "brooks"), false);
  assert.equal(microAllowed(micro, "nope", "kallaway"), false);
});

test("microTwins maps a library alias to the micro id, skipping self references", () => {
  const twins = microTwins(micro);
  assert.equal(twins.get("push-in-punch"), "punch-in");
  assert.equal(twins.get("highlight-the-word"), "highlight-sweep");
  assert.equal(twins.has("highlight-sweep"), false);
  assert.equal(microTwins(null).size, 0);
});

test("rendersFor: native + engine + allowed micro, minus deny, sorted", () => {
  const techniques = [tech("hard-cut"), tech("angka", { brooks: ["angka-besar"] }), tech("flash-frame"), tech("punch-in"), tech("highlight-sweep"), tech("idle")];
  assert.deepEqual(rendersFor("brooks", techniques, micro, []), ["angka", "hard-cut", "jump-cut-presenter", "punch-in"]);
  assert.deepEqual(rendersFor("brooks", techniques, micro, ["punch-in"]), ["angka", "hard-cut", "jump-cut-presenter"]);
  assert.deepEqual(rendersFor("kallaway", techniques, null, []), ["hard-cut", "jump-cut-presenter", "tahan-diam"]);
});

test("preferDrawn keeps drawn ids and swaps in the micro twin", () => {
  const twins = microTwins(micro);
  const renders = ["hard-cut", "highlight-sweep", "punch-in"];
  assert.deepEqual(preferDrawn(["hard-cut", "highlight-the-word", "push-in-punch", "morph-bentuk", "highlight-sweep"], renders, twins), ["hard-cut", "highlight-sweep", "punch-in"]);
});

test("shotLine and refTags compact a card", () => {
  const shot = { t0: 0, t1: 2.5, shot_type: "close-up", camera: "slow push", motion: "", transition_in: { tag: "whip-blur" }, visual_device: "caption", line_type: "hook" };
  assert.equal(shotLine(shot as never), "0-2.5 | close-up | camera slow push | in whip-blur | device caption | line hook");
  const card = { id: "c1", techniques: [{ tag: "punch-in" }], shots: [shot], transitions: { counts: { "hard-cut": 3 } } };
  assert.deepEqual(refTags(card as never), ["hard-cut", "punch-in", "whip-blur"]);
});

test("refOrder puts the films with most drawn moves first, ties by id", () => {
  const drawn = new Set(["punch-in", "hard-cut"]);
  const cards = [
    { id: "b", tags: ["punch-in"] },
    { id: "a", tags: ["x"] },
    { id: "c", tags: ["punch-in", "hard-cut"] },
    { id: "d", tags: ["hard-cut"] },
  ];
  assert.deepEqual(refOrder(cards, drawn), ["c", "b", "d", "a"]);
  assert.deepEqual(refOrder([...cards].reverse(), drawn), ["c", "b", "d", "a"]);
});

test("parseMusicCatalog reads the array out of the TS module", () => {
  const ts = [
    'import type { MusicTrack } from "./types";',
    "export const MUSIC_CATALOG: readonly MusicTrack[] = [",
    '  { "id": "m1", "genre": "lofi", "moods": ["calm"], "durationSec": 92.4, "url": "x" },',
    '  { "id": "m2", "genre": "pop", "moods": ["bright", "fast"], "durationSec": 60 }',
    "];",
    "export const other = [];",
  ].join("\n");
  assert.deepEqual(parseMusicCatalog(ts), [
    { id: "m1", genre: "lofi", moods: ["calm"], durationSec: 92.4 },
    { id: "m2", genre: "pop", moods: ["bright", "fast"], durationSec: 60 },
  ]);
  assert.throws(() => parseMusicCatalog("export const X = [];"));
});

test("pictureLines counts only the picture looks, per category", () => {
  const rows = [
    { id: "t2", gaya: "terakota", kategori: "hewan", nama: "Kucing" },
    { id: "t1", gaya: "terakota", kategori: "hewan", nama: "Anjing" },
    { id: "f1", gaya: "flanel", kategori: "hewan", nama: "kucing" },
    { id: "d1", gaya: "dmz-merah", kategori: "hewan", nama: "Gajah" },
    { id: "f2", gaya: "flanel", kategori: "benda", nama: "Kursi" },
    { id: "f3", gaya: "flanel", nama: "tanpa kategori" },
  ];
  const lines = pictureLines(rows).map((l) => JSON.parse(l));
  assert.deepEqual(lines, [
    { category: "benda", objects: { terakota: 0, flanel: 1 }, examples: ["kursi"] },
    { category: "hewan", objects: { terakota: 2, flanel: 1 }, examples: ["kucing", "anjing"] },
  ]);
  assert.deepEqual(pictureLines([...rows].reverse()), pictureLines(rows));
});

test("PACKS: S within L within XL, music and pictures before references", () => {
  const prefix = (a: string[], b: string[]) => a.every((x, i) => b[i] === x);
  assert.ok(prefix(PACKS.S!, PACKS.L!));
  assert.ok(prefix(PACKS.L!, PACKS.XL!));
  for (const s of ["music", "pictures"]) assert.ok(PACKS.L!.indexOf(s) < PACKS.L!.indexOf("references"));
});
