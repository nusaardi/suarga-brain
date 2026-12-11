// Micro-technique rules per selling style, written as technique ids from the technique list.
// `deny` is enforced by the checker; `prefer` is shown to the model as the style's usual palette.
// Families in deny (e.g. "family:MORPH") expand to every technique of that family.
import type { Style } from "./sources.ts";

export const STYLE_RULES: Record<Style, { character: string; prefer: string[]; deny: string[]; notes: string[] }> = {
  "ali-abdaal": {
    character: "Friendly teacher: whiteboard, handwriting, warm cards.",
    prefer: ["hard-cut", "jump-cut-presenter", "slow-push-in", "draw-on-path", "highlight-the-word", "list-stack-build", "counter-big-number", "typewriter", "colour-field", "cta-pop", "mask-reveal"],
    deny: ["flash-frame", "goyang", "whip-blur"],
    notes: ["No glitch looks."],
  },
  brooks: {
    character: "Calm, serif type, studio light.",
    prefer: ["hard-cut", "whip-blur", "slow-push-in", "dip-to-black", "tahan-diam", "hening-beku", "pulse-glow", "colour-field", "morph-bentuk", "draw-on-path", "blur-in", "kinetic-replace"],
    deny: ["flash-frame", "goyang", "particle-burst"],
    notes: ["No big scale pops."],
  },
  kallaway: {
    character: "Fast and data-dense: boards above the speaker.",
    prefer: ["hard-cut", "flash-frame", "goyang", "kata-kunci-banting", "counter-big-number", "progress-meter", "list-stack-build", "panah-penunjuk", "slot-swap", "scramble-decode", "push-transition", "split-screen", "cta-pop", "zoom-into-detail"],
    deny: [],
    notes: ["No long dissolves.", "hening-beku at most 2 s."],
  },
  "podcast-minimal": {
    character: "Almost no decoration: the speaker carries the video.",
    prefer: ["hard-cut", "slow-push-in", "zoom-into-detail", "lower-third", "caption-kinetik", "tahan-diam"],
    deny: ["family:MORPH", "flash-frame", "particle-burst"],
    notes: ["No sound effects."],
  },
  faceless: {
    character: "Paper, sentences, scribbles; no camera moves.",
    prefer: ["hard-cut", "colour-field", "highlight-the-word", "draw-on-path", "panah-penunjuk", "counter-big-number", "typewriter"],
    deny: ["family:KAMERA", "family:MORPH", "pulse-glow", "light-bloom"],
    notes: [],
  },
  "faceless-brooks": {
    character: "Full graphics, one idea per shot.",
    prefer: ["match-cut-shape", "match-cut-colour", "morph-bentuk", "element-carry-over", "zoom-through", "mask-reveal", "typewriter", "kinetic-replace", "light-sweep"],
    deny: ["goyang", "flash-frame"],
    notes: ["Any class B technique fits."],
  },
};
