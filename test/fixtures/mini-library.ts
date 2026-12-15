// A made-up library for tests that must run from a clean clone: one style, ids invented for the test (the real
// catalogs and pack index are private). Same shapes as the production pack index and a render-spec catalog.
import type { CatalogFile, PackIndex } from "../../src/pack-index.ts";

export const MINI_INDEX: PackIndex = {
  id: "mini",
  techniqueIds: ["flash-frame", "hold-still", "push-in"],
  techniques: { "flash-frame": { engine: {} }, "hold-still": { engine: {} }, "push-in": { engine: { "demo-a": ["title"] } }, "not-in-pack": { engine: {} } },
  formats: ["listicle", "story"],
  hookFormulas: ["H1", "H2"],
  refs: ["r-01"],
  styles: { "demo-a": { deny: ["flash-frame"], prefer: ["push-in"] }, "no-catalog": { deny: [], prefer: [] } },
};

export const MINI_CATALOGS: Record<string, CatalogFile> = {
  "demo-a": {
    style: "demo-a",
    objects: [
      { id: "title", use: "The opening line, on screen from the first frame." },
      { id: "number", use: 'One "big" number with its unit, counting up from zero while the speaker says it out loud.' },
      { id: "label", use: "" },
      { id: "broll", use: "Stock footage." },
      { id: "debug-grid", use: "Layout grid.", internal: true },
    ],
    scriptMap: [{ says: "The opening promise or title", use: "title" }, { says: "A number or statistic", use: "number" }],
    rejected: { broll: "needs stock footage" },
  },
};
