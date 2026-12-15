// Catalog objects the renderer cannot draw yet. In suarga packages/render-spec (src/compile/index.ts build()),
// an object whose style compiler has no template is dropped with reason "no_template" (and the few that need
// an uploaded asset with "needs_asset"), so a pick of one renders nothing. The checker still accepts them
// (render-spec mirrors it byte for byte, scripts/export-check-parity.ts); the grammar and the distilled data
// leave them out so a small model never learns to pick them. Taken from render-spec
// src/compile/styles/*.ts at suarga e40b54d; update when a style gains a template.
export const NO_TEMPLATE: Readonly<Record<string, readonly string[]>> = {
  kallaway: ["kartu-grid", "kipas-kartu", "bingkai-bidik"],
  "ali-abdaal": [
    "pembatas-titik", "garis-tangan", "kurung-penghubung", "matriks-2x2", "diagram-tumbuh", "kartu-chat", "kartu-ui:baris",
    "kartu-ui:split", "kartu-ui:fase", "kartu-ui:minggu", "kartu-ui:galeri", "cutaway-hp", "cutaway-editor",
  ],
  brooks: [
    "plate", "glow-kepala", "halaman-jurnal", "orbit", "kuadran-callback", "ikon-neon", "lingkaran-menyatu", "jaringan-titik",
    "diagram-berkas", "url-ketik", "endlab", "color-pop",
  ],
  "podcast-minimal": [],
  faceless: [],
  "faceless-brooks": [
    "bebas", "kartu", "diagram", "grafik", "lingkaran", "cincin", "bulan", "layar", "logo", "polaroid", "matriks", "venn", "pai",
    "orbit", "ketik",
  ],
};

/** The object renders in this style (unknown styles: assume it does). */
export const renderable = (style: string, objectId: string) => !NO_TEMPLATE[style]?.includes(objectId);
