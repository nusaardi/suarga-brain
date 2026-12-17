// Catalog objects the renderer cannot draw yet. In suarga packages/render-spec (src/compile/index.ts build()),
// an object whose style compiler has no template is dropped with reason "no_template" (and the few that need
// an uploaded asset with "needs_asset"), so a pick of one renders nothing. The checker still accepts them
// (render-spec mirrors it byte for byte, scripts/export-check-parity.ts); the grammar and the distilled data
// leave them out so a small model never learns to pick them. Taken from render-spec
// src/compile/styles/*.ts on suarga branch claude/e-lapis-editor (E7, 17 Dec 2026); update when a style gains a template.
export const NO_TEMPLATE: Readonly<Record<string, readonly string[]>> = {
  kallaway: [],
  "ali-abdaal": [],
  // glow-kepala needs dark-studio footage the compiler cannot detect; a pick of it is drawn as dorong-pelan.
  brooks: ["glow-kepala"],
  "podcast-minimal": [],
  faceless: [],
  "faceless-brooks": [],
};

/** The object renders in this style (unknown styles: assume it does). */
export const renderable = (style: string, objectId: string) => !NO_TEMPLATE[style]?.includes(objectId);
