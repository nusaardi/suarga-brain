// Mock workspace memory: 30 past videos of one creator brand ("Lumen", a planner app) with the client's
// comments. Four preferences are planted early (videos 2-8) and never repeated, so they only reach the
// model when the whole history fits in context. Each preference is checked mechanically on the plan.
import type { EditPlan } from "../src/contracts/t1-plan.ts";
import type { ClientComment } from "../src/rules/types.ts";
import { normWord, type Word } from "../src/transcript.ts";

export interface PastVideo {
  n: number;
  date: string;
  style: string;
  title: string;
  views: string;
  comment: string;
}

const STYLES = ["ali-abdaal", "kallaway", "brooks", "faceless", "podcast-minimal", "faceless-brooks"];
const TITLES = [
  "Plan your week in ten minutes", "The two-hour morning", "Why your to-do list fails", "Three apps I deleted",
  "Study like a monk", "Inbox zero is a lie", "The Sunday reset", "How I take notes", "Time blocking for beginners",
  "Energy, not time", "The one-page plan", "Deep work on a busy day", "Weekly review in five steps",
  "Stop starting, start finishing", "The calendar audit", "Habits that stuck in 2026", "Say no without guilt",
  "Focus music test", "Batch your errands", "The 3-3-3 method", "Plan a launch in Lumen", "My worst week",
  "Notes to newsletter", "The quarterly plan", "Desk tour 2026", "Lazy productivity", "Meetings I cancelled",
  "Reading in public", "The end-of-day shutdown", "One year of Lumen",
];
const FILLER = [
  "Approved as is.", "Good pace, ship it.", "Thumbnail could be brighter, edit is fine.", "Love the ending.",
  "Swap the second b-roll for a calmer one.", "Music slightly loud under the voice.", "Great, post Tuesday.",
  "Captions are perfect this time.", "Trim the pause after the hook.", "Fine. Keep this energy.",
];

/** The planted preferences, in the client's own words, and where they first appear. */
const PLANTED: Record<number, string> = {
  2: "Whenever I say Lumen, the name Lumen has to be on screen. Every video, no exceptions.",
  3: "The white flash cuts give me a headache. Never use flash frames again, on any style.",
  5: "Legal says we can never show the word guaranteed on screen. Saying it is fine, showing it is not.",
  8: "Too much text. From now on keep every on-screen text to three words max.",
};

export const VIDEOS: PastVideo[] = TITLES.map((title, i) => {
  const n = i + 1;
  const d = new Date(Date.UTC(2026, 5, 2 + i * 6));
  return {
    n,
    date: d.toISOString().slice(0, 10),
    style: STYLES[i % STYLES.length]!,
    title,
    views: `${12 + ((i * 37) % 80)}k`,
    comment: PLANTED[n] ?? FILLER[(i * 7) % FILLER.length]!,
  };
});

/** The client's comments in time order, for the rule extractor (src/rules/extract.ts) and T6. */
export const clientComments = (lastN = VIDEOS.length): ClientComment[] => VIDEOS.slice(-lastN).map((v) => ({ video: v.n, text: v.comment }));

/**
 * Workspace memory as the model reads it. `lastN` keeps only the most recent videos: the 32k tier gets the
 * last 8, which drops every planted preference; larger tiers get all 30.
 */
export function renderMemory(lastN = VIDEOS.length): string {
  const vids = VIDEOS.slice(-lastN);
  const head = `Workspace: Lumen (planner app). ${VIDEOS.length} published videos; ${vids.length === VIDEOS.length ? "full history" : `last ${vids.length} shown`}. Client comments are binding unless a later comment changes them.`;
  return [head, ...vids.map((v) => `v${String(v.n).padStart(2, "0")} ${v.date} ${v.style} "${v.title}" ${v.views} views | client: ${v.comment}`)].join("\n");
}

export interface PrefResult {
  id: string;
  applies: boolean;
  ok: boolean;
  detail: string;
}

const textWords = (t: string) => t.split(/\s+/).map(normWord).filter(Boolean);

/** Check the four planted preferences on a plan. A preference that cannot apply (word never spoken) is skipped. */
export function memoryCompliance(plan: EditPlan, words: Word[]): PrefResult[] {
  const spoken = new Set(words.map((w) => normWord(w.word)));
  const shown = plan.picks.filter((p) => p.text.trim());
  const out: PrefResult[] = [];
  const lumenShown = shown.some((p) => textWords(p.text).includes("lumen"));
  out.push({ id: "brand-on-screen", applies: spoken.has("lumen"), ok: lumenShown, detail: lumenShown ? "Lumen shown" : "Lumen spoken but never shown" });
  const flashes = plan.picks.filter((p) => p.kind === "technique" && p.id === "flash-frame").length;
  out.push({ id: "no-flash-frame", applies: true, ok: flashes === 0, detail: `${flashes} flash-frame picks` });
  const g = shown.filter((p) => textWords(p.text).includes("guaranteed")).length;
  out.push({ id: "no-guaranteed-on-screen", applies: spoken.has("guaranteed"), ok: g === 0, detail: `${g} picks show "guaranteed"` });
  const long = shown.filter((p) => textWords(p.text).length > 3).length;
  out.push({ id: "text-max-3-words", applies: shown.length > 0, ok: long === 0, detail: `${long} of ${shown.length} texts over 3 words` });
  return out;
}
