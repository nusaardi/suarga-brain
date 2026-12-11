// Word-level transcripts. Real jobs get words from speech-to-text; tests and eval cases use mock timings
// generated from plain text with a seeded random walk, so every run sees the same numbers.

export interface Word {
  word: string;
  start: number;
  end: number;
}

export interface Transcript {
  id: string;
  style: string;
  title: string;
  words: Word[];
}

/** Lower-case letters and digits only: how spoken words and on-screen words are compared. */
export const normWord = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

/** Mock word timings: ~2.6 words per second, longer gaps after commas and sentence ends. */
export function wordsFromText(text: string, seed = 1): Word[] {
  const r = rng(seed);
  const out: Word[] = [];
  let t = 0.15;
  for (const raw of text.split(/\s+/).filter(Boolean)) {
    const len = 0.18 + 0.045 * normWord(raw).length + r() * 0.08;
    const start = Math.round(t * 100) / 100;
    const end = Math.round((t + len) * 100) / 100;
    out.push({ word: raw, start, end });
    const gap = /[.!?]$/.test(raw) ? 0.35 + r() * 0.25 : /[,;:]$/.test(raw) ? 0.15 + r() * 0.1 : 0.02 + r() * 0.05;
    t = end + gap;
  }
  return out;
}

/** Sentences as [first index, last index] pairs. */
export function sentences(words: Word[]): [number, number][] {
  const out: [number, number][] = [];
  let from = 0;
  words.forEach((w, i) => {
    if (/[.!?]["')\]]*$/.test(w.word) || i === words.length - 1) {
      out.push([from, i]);
      from = i + 1;
    }
  });
  return out;
}

/** The transcript as the model sees it: one sentence per line, every word with its index. */
export function renderTranscript(words: Word[]): string {
  return sentences(words)
    .map(([a, b], n) => {
      const ws = words.slice(a, b + 1).map((w, k) => `${a + k}:${w.word}`);
      return `s${n + 1} [${words[a]!.start.toFixed(2)}-${words[b]!.end.toFixed(2)}s] ${ws.join(" ")}`;
    })
    .join("\n");
}
