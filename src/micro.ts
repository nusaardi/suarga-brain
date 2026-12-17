// Camera moves and transitions the renderer can lay over the recording, per style (the shared micro layer).
// Copied from suarga packages/render-spec/src/catalog/_mikro.json (families KAMERA and SAMBUNGAN) at f-gabung
// 8eba289; test/micro.test.ts fails when a style list here names an unknown style. Update when that table changes.
export interface MicroMove {
  id: string;
  lane: "camera" | "cut";
  use: string;
  styles: readonly string[];
}

export const MICRO_MOVES: readonly MicroMove[] = [
  {
    "id": "punch-in",
    "lane": "camera",
    "use": "Cut closer on the word that carries the point, then cut back out.",
    "styles": [
      "ali-abdaal",
      "kallaway"
    ]
  },
  {
    "id": "slow-push-in",
    "lane": "camera",
    "use": "A slow drift closer across one thought, for weight or intimacy.",
    "styles": [
      "ali-abdaal",
      "brooks",
      "podcast-minimal"
    ]
  },
  {
    "id": "pull-out-reveal",
    "lane": "camera",
    "use": "Start close and pull back to the full frame when the bigger picture lands.",
    "styles": [
      "ali-abdaal",
      "kallaway"
    ]
  },
  {
    "id": "zoom-into-detail",
    "lane": "camera",
    "use": "Ease into one spot of the frame that the words point at, hold, then ease back.",
    "styles": [
      "podcast-minimal",
      "kallaway"
    ]
  },
  {
    "id": "hook-pemicu-dekat",
    "lane": "camera",
    "use": "Open the video already close on the speaker, then snap wide when the hook line ends.",
    "styles": [
      "kallaway",
      "ali-abdaal"
    ]
  },
  {
    "id": "goyang",
    "lane": "camera",
    "use": "A short camera shake on an impact word.",
    "styles": [
      "kallaway"
    ]
  },
  {
    "id": "dissolve",
    "lane": "cut",
    "use": "Blend one shot into the next at a cut, for a soft change of time or topic.",
    "styles": [
      "ali-abdaal",
      "faceless-brooks"
    ]
  },
  {
    "id": "dip-to-black",
    "lane": "cut",
    "use": "Dip through black at a cut to close a chapter.",
    "styles": [
      "brooks",
      "faceless-brooks"
    ]
  },
  {
    "id": "dip-to-white",
    "lane": "cut",
    "use": "Dip through white at a cut for a bright reset.",
    "styles": [
      "ali-abdaal",
      "faceless-brooks"
    ]
  },
  {
    "id": "flash-frame",
    "lane": "cut",
    "use": "A one or two frame white flash on a hard cut or an impact word.",
    "styles": [
      "kallaway",
      "faceless-brooks"
    ]
  },
  {
    "id": "whip-blur",
    "lane": "cut",
    "use": "A fast directional blur across a cut, as if the camera whipped to the next shot.",
    "styles": [
      "brooks",
      "kallaway"
    ]
  },
  {
    "id": "push-transition",
    "lane": "cut",
    "use": "The next shot pushes the current one off screen at a cut.",
    "styles": [
      "kallaway"
    ]
  },
  {
    "id": "j-cut",
    "lane": "cut",
    "use": "At a cut, the next shot is heard before it is seen.",
    "styles": [
      "podcast-minimal"
    ]
  },
  {
    "id": "l-cut",
    "lane": "cut",
    "use": "At a cut, the picture moves on while the previous line is still heard.",
    "styles": [
      "podcast-minimal"
    ]
  }
];

/** Camera or cut technique ids a style allows. */
export const movesFor = (style: string, lane: "camera" | "cut") => MICRO_MOVES.filter((m) => m.lane === lane && m.styles.includes(style)).map((m) => m.id);

/** The table as the model reads it: one line per style and lane, then what each move is for. */
export function movesText(styles: readonly string[]): string {
  const lines: string[] = [];
  for (const s of styles) {
    const cam = movesFor(s, "camera");
    const cut = movesFor(s, "cut");
    lines.push(`- ${s}: camera ${cam.length ? cam.join(", ") : "(none)"}; cut ${cut.length ? cut.join(", ") : "(none)"}`);
  }
  lines.push("What each move is for:");
  for (const m of MICRO_MOVES) lines.push(`- ${m.id} (${m.lane}): ${m.use}`);
  return lines.join("\n");
}
