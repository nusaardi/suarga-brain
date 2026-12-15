# Suarga Brain

A whole editing studio in one prompt.

Suarga turns a raw phone recording into a finished short video. Code cuts and renders. The model's only job is to choose: which on-screen object, which micro technique, which reference, on which spoken word. Suarga Brain is that chooser, built on Savant's 4M-token context.

## The result in one table

The same 20 recordings were planned five times. The job text never changed; only the amount of context around it did. The client's rules were each said once, early in a 30-video history, and never repeated.

| Context | Client rules followed | Passed the checker first try | Time per plan (median) | List price per plan |
|---|---:|---:|---:|---:|
| 32k | 26/53 (**49%**) | 75% | 193 s | $0.0074 |
| 200k | 52/53 (**98%**) | 85% | 138 s | $0.021 |
| 200k + craft foundation (300k) | 49/51 (96%) | 90% | 135 s | $0.028 |
| 2M | 52/53 (98%) | 85% | 280 s | $0.218 |
| 3.5M | 44/49 (90%) | 90% | 504 s | $0.355 |

At 32k the model sees the last 8 videos and a keyword-filtered slice of the library, which is what a small-context model with retrieval gets. It follows half of the client's rules, because the rules were given in videos 2, 3, 5 and 8 and retrieval has no way to know they matter before the plan exists. With the whole workspace in the prompt (200k and up) it follows 98%. Compliance is counted by code, not by a judge model. Every one of the 100 calls, with its checker errors and every missed rule, is in `eval/RESULTS.md`; the setup is under "Does the context matter?" below.

What we took from it: the client's whole history belongs in the prompt, and past 200k the extra library costs time without buying compliance. Suarga's production planner therefore runs the 200k pack by default (style catalogs, techniques, formats and as many reference breakdowns as fit, cached as one prefix); the 2M and 3.5M packs stay in this repo for the tasks that search the asset index and the hook bank.

The craft foundation row adds about 99k tokens of editing, producing and content-creation principles in front of the 200k input: rules mined by Savant from 30 video courses, plus what 10,671 labeled talking-head reels show about the videos that beat their own account's median. Against 200k: client rules 49/51 vs 52/53 (two misses instead of one, each a single on-screen text of 4+ words), first-try pass 18/20 vs 17/20, no new kind of checker error, at 1.5x the prompt. The foundation is derived from course material, so like the library it is private and not in this repo; tests skip that size when `packs/out/craft.txt` is absent.

## Why long context

A human editor works with everything in their head at once: every technique they know, every reference film they have studied, the client's taste, and every note the client ever gave. Suarga Brain gives the model the same thing in a single prompt.

The static library (built by `npm run packs`, measured on Savant's own tokenizer):

| Section | Items | Characters | Tokens (est.) |
|---|---:|---:|---:|
| Style catalogs (6 styles, every object the renderer can draw) | 6 | 39,162 | 10,685 |
| Micro technique dictionary (camera, cuts, morphs, masks, type, light) | 77 | 33,925 | 9,256 |
| Script formats and hook formulas | 180 | 143,230 | 39,080 |
| Shot-by-shot breakdowns of reference films | 185 | 1,786,640 | 487,487 |
| Asset index (cutouts, icons, b-roll, music) | 37,608 | 6,809,909 | 1,858,092 |
| Outlier hooks with view multiples | 11,736 | 4,704,197 | 1,283,546 |

Three packs are cut from it:

| Pack | Sections | Size | Tokens |
|---|---|---:|---:|
| S | catalogs, techniques, formats | 0.22 MB | 59,236 (est.) |
| L | S + references + assets | 8.82 MB | 2,404,877 (est.) |
| XL | everything | 13.52 MB | **3,688,407 (measured)** |

Calibration: 3.665 characters per token, from Savant's `prompt_tokens` on the full XL pack.

Every prompt has the same order, so the prefix is cached between calls:

1. system: the static library pack
2. user: `=== WORKSPACE MEMORY ===` (the brand's past videos, review comments, approvals)
3. user: `=== TASK ===` and `=== JOB ===` (word-level transcript, scene data)

The model does not write prose. It returns a short, flat JSON list of ids. Every pick names the technique, object, format and reference it came from, and a code checker rejects any id that is not in the pack or any text the speaker did not say.

## Contracts

Each task has a flat JSON schema, an instruction block, and a code checker. T1 runs in mode "full" by default; faster modes are measured in "T1 speed" and defined in `src/plan.ts`. A plan that fails the checker is retried once with the errors appended; if it fails again, a deterministic fallback plan is used. The worst case is a plain edit, never a broken one.

| Task | Model returns | Checker rejects |
|---|---|---|
| T1 edit plan | format, hook formula, one pick per beat (word index, object, technique, reference, on-screen text) | unknown or denied ids, word index out of range, text not spoken in the window, too few picks |
| T2 hooks | 5 hook picks from the hook bank, each with a rewritten line | wrong count, ids outside the bank, duplicates, empty or over-long lines |
| T3 assets | asset per word from the library or from web candidates | word index out of range, web asset without its exact URL, library asset with a URL |
| T4 revision | patch operations on an existing plan (remove, swap, shift, set_text, set_knob, set_music) | bad op or knob, then the patched plan goes through the T1 checker |
| T5 takes | one take per group of repeated takes, plus the group order | take outside its group, two takes for one group, order that skips or repeats a group |
| T6 client rules | the standing rules in the client's review comments (max_words, must_show, banned_word, no_flash, min_gap, caption_off), each with the video and the sentence it came from | unknown kind, a number out of bounds, a word that is not in its quote, a quote that is not in the cited comment, the same rule twice |

Code: `src/contracts/` (schemas and checkers), `src/plan.ts` (call, check, retry, fallback), `src/fallback.ts`.

### Client rules (T6)

`src/rules/extract.ts` reads the comments oldest first, one sentence at a time, and keeps the standing rules; a later sentence of the same rule replaces it ("five words max" after "three words max") and a few phrasings lift one ("flash frames are fine again", "bring the captions back"). On the mock workspace it finds the four planted rules and nothing in the filler comments. `src/rules/check.ts` holds a plan to them by code: on-screen word counts, the must-show word whenever it is spoken, banned words on screen, flash and strobe techniques, seconds between pick starts (picks on the same word are one moment), caption objects. Its verdicts match the eval's memory score on all 20 transcripts. T6 (`src/contracts/t6-rules.ts`) is the same rule shape for a model, and its checker refuses any rule whose quote is not in the comment it cites.

### Distillation set (`npm run distill`)

`scripts/distill.ts` turns plans the big model got right into chat examples for a small local planner in compact mode (`src/compact-job.ts`): system = the compact line format, user = the style's catalog (ids and short use notes, no library text), the client's rules and the indexed transcript, assistant = the plan as t1-compact lines (no reasons, references or mem lines). An example is kept only if its answer is inside the style's grammar, passes the T1 checker and the client rules, and survives a byte-exact compact round trip. `"` and `\` in on-screen text become `'` and a space, because the grammar forbids them. Identical examples are written once; val is sha256(user message) mod 10 = 0, so one job never straddles the split. Fallback plans go to `synthetic.jsonl`, each line marked `"synthetic": true`. `stats.json` has counts, drop reasons with samples, and token estimates per split.

```
npm run distill -- --fixtures <suarga>/packages/render-spec/test/fixtures/compile \
  --index <suarga>/packages/render-spec/test/fixtures/brain/pack-index.json --catalogs <suarga>/packages/render-spec/src/catalog
npm run distill -- --plans runs/eval/subq-savant-1.4-plans.jsonl --tiers 200k   # eval rows, ids from packs/out
```

On the 40 compile fixtures: 16 train, 1 val, 18 synthetic; 3 dropped for breaking the client's 3-word limit, 2 motion-demo jobs dropped because the production pack has no motion-demo style. Prompts are about 1,600-1,900 tokens, answers 100-200.

### Local eval (`npm run eval:local`)

`eval/local.ts` plans the 20 eval recordings on a local OpenAI-compatible server (`LOCAL_BASE_URL`, see `.env.example`) in compact mode: the prompt is the distillation prompt, the request carries the style's GBNF grammar (`LOCAL_GRAMMAR_FIELD`, `grammar` for llama.cpp), the answer is read with `parseCompact`, and the T1 checker and the client rules score it. `--attempts 2` retries once with the errors. The harness refuses an endpoint outside this machine or a private network unless `--allow-remote` is given, so it cannot reach a paid API by accident. Rows go to `runs/eval/local-<model>.jsonl`.

```
LOCAL_BASE_URL=http://127.0.0.1:8080/v1 npm run eval:local -- --cases c01,c03 \
  --index <suarga>/packages/render-spec/test/fixtures/brain/pack-index.json --catalogs <suarga>/packages/render-spec/src/catalog
```

## Measured on Savant

Model `subq-savant-1.4`, `reasoning_effort: "low"`, structured output (`json_schema`). Prices are list prices ($0.10 per 1M input, $0.01 cached, $0.50 output). Billed price is $0 until 13 Dec 2026.

### Context probes

| Probe | Prompt tokens | Cached | Time | Output tokens | Needles found | List price |
|---|---:|---:|---:|---:|---:|---:|
| Pack S, call 1 | 73,739 | 0 | 2.3 s | short | 2/2 | – |
| Pack S, call 2 (same prefix) | 73,739 | 73,728 | 1.8 s | short | 2/2 | – |
| 1M tokens | 995,943 | – | 39.5 s (headers 16 s) | 106 | 4/4 | $0.0996 |
| Full XL (3.69M tokens) | 3,688,407 | – | 323.5 s (headers 18.1 s) | 10,937 | 4/5 | $0.374 |

Needles are facts planted at known depths of the pack; the model must quote them back.

### Six recordings, one per style (F3, pack S)

`npm run f3`: each case planned on pack S with the full workspace memory, then checked. Run in T1 mode "full" (the default).

| Case | Style | Passed checker | Picks | Distinct objects | Memory rules | Time | Reasoning / output tokens | Cached prompt tokens | List price |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|
| c01 | ali-abdaal | first attempt | 13 | 10 | 4/4 | 69.3 s | 3,588 / 4,571 | 0 of 75,685 | $0.0099 |
| c02 | brooks | first attempt | 19 | 7 | 2/2 | 168.6 s | 8,443 / 9,637 | 73,600 of 75,610 | $0.0058 |
| c03 | kallaway | first attempt | 25 | 11 | 4/4 | 253.3 s | 16,045 / 17,703 | 0 of 75,650 | $0.0164 |
| c04 | podcast-minimal | first attempt | 10 | 4 | 2/2 | 63.0 s | 2,823 / 3,518 | 0 of 75,633 | $0.0093 |
| c05 | faceless | first attempt | 12 | 3 | 2/2 | 211.7 s | 10,701 / 11,469 | 0 of 75,594 | $0.0133 |
| c06 | faceless-brooks | first attempt | 23 | 9 | 2/2 | 259.3 s | 11,448 / 12,650 | 75,008 of 75,586 | $0.0071 |

Broken-plan test (`npm run f3 -- --skip-model`): a writer that returns an invented format, hook formula, object, technique, reference and unspoken text is rejected on both attempts for all six styles, and the automatic plan that replaces it passes the checker.

On pack S, 86 to 95% of each call's time passes before the first answer token (reading 75k tokens takes a few seconds; the rest is reasoning); the JSON itself streams in 8 to 21 s. See "T1 speed" below.


### Four context sizes (F4 flow proof, case c03)

`npm run eval -- subq-savant-1.4 --cases c03`, T1 mode "full". Full table: `eval/RESULTS.md`.

| Size | Prompt tokens | Passed checker (first attempt) | Distinct objects | Memory rules | Time | Reasoning / output tokens | List price |
|---|---:|---|---:|---:|---:|---:|---:|
| 32k | 21,804 | yes | 9 | 2/4 | 201 s | 10,271 / 11,171 | $0.0078 |
| 200k | 201,010 | yes | 12 | 4/4 | 131 s | 7,375 / 8,331 | $0.024 |
| 2M | 2,132,740 | no: one object id from another style | 9 | 4/4 | 226 s | 4,126 / 5,107 | $0.216 |
| 3.5M | 3,524,616 | yes | 10 | 4/4 | 233 s | 3,341 / 4,094 | $0.355 |

The 32k plan breaks two of the client's rules it never saw (brand not on screen, on-screen text over 3 words); every size with the full memory follows all four. In normal use the 2M plan would get its one retry with the checker's error.


### Full eval: 20 recordings x 5 context sizes (100 plans)

`npm run eval -- subq-savant-1.4 --full --concurrency 5` for the four library sizes, then `--sizes 200k+craft --full --concurrency 8` for the craft foundation; T1 mode "full", one attempt per plan (no retry, so pass@1 is the raw model). Every call and every missed rule: `eval/RESULTS.md`.

| Size | Passed checker (first attempt) | Client rules followed | Picks per plan (mean) | Distinct objects (mean) | Time per plan (median) | List price per plan | List price, 20 plans |
|---|---:|---:|---:|---:|---:|---:|---:|
| 32k | 75% | 26/53 (49%) | 15.8 | 6.2 | 193 s | $0.0074 | $0.147 |
| 200k | 85% | 52/53 (98%) | 14.3 | 6.6 | 138 s | $0.021 | $0.415 |
| 200k+craft | 90% | 49/51 (96%) | 14.5 | 7.0 | 135 s | $0.028 | $0.560 |
| 2M | 85% | 52/53 (98%) | 16.9 | 8.1 | 280 s | $0.218 | $4.351 |
| 3.5M | 90% | 44/49 (90%) | 15.6 | 5.7 | 504 s | $0.355 | $7.105 |

Total list price $12.58; billed $0 (free period).

- **Memory is what makes plans follow the client.** With only the last 8 videos (32k), plans follow 49% of the client's rules: on-screen text over 3 words in 19 of 20 plans, brand never shown in 4. With the whole workspace (200k and up), 90-98%; every miss above 32k is a single text of 4+ words in an otherwise compliant plan. (3.5M counts 49 rules because one plan failed the schema and has no rules to score.)
- **Checker failures by kind.** 32k: 4 of 5 are a hook formula id that the keyword-filtered library did not contain. 200k-3.5M: on-screen words not spoken in that sentence (6), an id from another style's catalog or an unknown technique (2), one schema overflow (a `memory_used` note over 120 characters). All are caught by code; in the product each gets one retry with the error, then the fallback plan.
- **Time.** The main run sent 5 calls at once. SubQ rejected 17 of the 2M/3.5M calls with 429 "Concurrent input tokens limit exceeded"; those 17 were rerun (all answered) after the client learned to keep at most 4M prompt tokens in flight (`limits.concurrentInputTokens` in `src/providers.ts`). Large calls in the first pass include queueing on SubQ's side (up to 1,380 s); run one large prompt at a time, 2M took 233-322 s and 3.5M 207-399 s.
- **Cache.** 5 of 80 calls got a prefix-cache hit (none at 2M), so the price column is close to the uncached list price.
- **Craft foundation.** 200k+craft prompts are 300k tokens (the 200k input plus about 99k of craft text). Both missed rules are one text of 4+ words in an otherwise compliant plan; c12 failed the schema (a `memory_used` note over 120 characters), so its rules are not scored, as at 3.5M. The other failure is on-screen words not spoken in that sentence. No unknown technique or object id: the craft text writes its terms as plain words, not ids. 4 of 20 calls hit the prefix cache.


### T1 speed (pack S, cases c03 and c05)

Model `subq-savant-1.4`, pack S (about 75.6k prompt tokens), one attempt per case. "full" is the F3 run. Time is wall clock; for split it is the slowest part, and tokens are summed over the parts.

| Mode | Case | Calls | Passes checker | Time | Answer starts | Reasoning tokens | Output tokens | Cached prompt tokens | Picks | Memory rules |
|---|---|---:|---|---:|---:|---:|---:|---:|---:|---:|
| full | c03 | 1 | yes | 253.3 s | 238.1 s | 16,045 | 17,703 | 0 of 75,650 | 25 | 4/4 |
| full | c05 | 1 | yes | 211.7 s | 202.1 s | 10,701 | 11,469 | 0 of 75,594 | 12 | 2/2 |
| direct | c03 | 1 | yes | 61.7 s | 49.7 s | 2,088 | 2,834 | 75,008 of 75,701 | 12 | 3/4 |
| direct | c05 | 1 | yes | 37.3 s | 32.1 s | 1,627 | 2,307 | 0 of 75,645 | 12 | 2/2 |
| lean | c03 | 1 | no (cut off) | 105.2 s | - | 6,000 | 6,000 | 0 of 75,693 | 0 | - |
| lean | c05 | 1 | yes | 30.9 s | 26.9 s | 1,358 | 1,888 | 0 of 75,637 | 11 | 2/2 |
| split | c03 | 3 | yes | 179.4 s | 174.9 s | 19,885 | 20,721 | 150,528 of 227,203 | 22 | 4/4 |
| split | c05 | 3 | no (rejected) | 93.6 s | 90.5 s | 7,459 | 8,285 | 150,528 of 227,035 | 0 | - |

Modes: full = original instructions with a reason per pick; direct = plus "decide directly, do not compare alternatives"; lean = direct without the per-pick reason and with `max_tokens` 6000; split = lean, transcript split into 3 parts at sentence ends, planned in parallel and merged.

`npm run t1:modes` (10 calls).

Findings:

- Reasoning, not context, sets T1's time on pack S. Telling the model to decide directly cut reasoning from 10,701-16,045 tokens to 1,627-2,088 and time from 212-253 s to 37-62 s; both plans passed the checker. But on c03 it made 12 picks instead of 25 and broke one client rule (2 of 12 on-screen texts over 3 words). **"full" stays the default T1 mode: plan quality comes before speed.** "direct" is kept as an option (`mode: T1_MODES.direct`).
- `reasoning_effort` has no level below `low` and reasoning cannot be switched off (SubQ docs). `max_tokens` caps reasoning and answer together; it does not make the model reason less, it cuts the reply (lean c03: 6,000 reasoning tokens, no answer).
- Splitting the transcript was slower: each part still reasons over the whole job, and the slowest part sets the time.
- Prefix cache: our prompt bytes are identical up to the job (hits reach 75,648 tokens, through the shared transcript text), yet only about half of the calls hit, at random, with gaps from 0 s to 13 min and also between parallel calls started 3 s apart. SubQ documents no cache key or sticky routing, so the misses are on the provider's side. A hit saves cost ($0.0068 per pack-S call at list price), not time: reading 75k tokens takes 3-15 s either way.

## Does the context matter? (ablation)

`eval/` plans the same recordings at five context sizes. The job text is identical; only the library and memory around it change.

| Size | Library | Workspace memory |
|---|---|---|
| 32k | the XL pack filtered by keyword to this job (style catalog, techniques, best-matching formats, references, assets, hooks) | last 8 videos |
| 200k | the L pack cut to 195k tokens | all 30 videos |
| 200k+craft | the 200k library with the craft foundation (about 99k tokens, private) placed before the catalogs; about 300k prompt tokens | all 30 videos |
| 2M | the L pack cut to 2M tokens | all 30 videos |
| 3.5M | the XL pack cut to 3.5M tokens | all 30 videos |

The workspace is a mock brand, Lumen (a planner app), with 30 past videos. Four client rules are each given once, in videos 2, 3, 5 and 8, and never repeated: show the brand on screen, no flash frames, never put "guaranteed" on screen, on-screen text at most 3 words. The 32k run only sees the last 8 videos, so it cannot know them. Compliance is checked by code, not by a judge.

Each row records: prompt tokens, cached tokens, output and reasoning tokens, time, list and billed cost, pass on the first attempt, final source (model or fallback), checker errors, plan stats (valid objects, techniques and references, distinct counts) and the four rules.

## Run

Node 20 or newer. No runtime dependencies; TypeScript is only used for the typecheck.

```
cp .env.example .env        # paste SUBQ_API_KEY
npm install                 # typescript + @types/node only
npm run packs               # build packs/out/ from the library (private, see below)
npm run packs:check         # verify sizes and hashes against packs/manifest.json
npm run ping                # one tiny call
npm run probe:cache         # pack S twice, shows cached tokens
npm run probe:1m            # 1M-token needle test
npm run probe:4m            # full XL needle test (about 5 minutes)
npm run f3                  # plan 6 recordings (one per style) + broken-plan test
npm run f3 -- --skip-model  # broken-plan test only, no API calls
npm run t1:modes            # T1 speed by mode: c03 + c05 on pack S, 10 calls
npm run eval -- subq-savant-1.4 --cases c01   # 1 case x 4 sizes = 4 calls
npm run eval -- subq-savant-1.4 --full --concurrency 5   # 20 cases x 4 sizes = 80 calls, about 2 h
npm run distill -- --fixtures <dir> --index <pack-index.json> --catalogs <dir>   # distillation set, no calls
npm run eval:local -- --cases c01                       # local model, compact mode (LOCAL_BASE_URL)
npm run typecheck
npm test
```

`eval` refuses to make more than 4 calls without `--full`. Options: `--cases c01,c02`, `--sizes 32k,2M` (the default is every size except `200k+craft`, which runs only when named and needs `packs/out/craft.txt`), `--attempts 2` (default 1, so the first attempt is what is measured). `--concurrency 5` runs that many calls at once (default 1, at most 10). `--retry-errors` reruns only the pairs whose last call got no answer (429, 5xx, timeout); `--report` rewrites `eval/RESULTS.md` without calling the model. Results go to `runs/eval/<model>.jsonl` and `eval/RESULTS.md`. Every model call is logged to `runs/calls.jsonl`.

### What is in this repo and what is not

In the repo: the model client, the prompt builder, the five contracts with their checkers, the fallback planner, the pack builder, the 20 eval cases, the mock workspace memory, the eval runner and every measured result (`eval/RESULTS.md`, `eval/T1-MODES.md`, `packs/manifest.json` with the size and hash of each pack).

Not in the repo: the library the packs are built from, and the built packs in `packs/out/` (27 MB). The library is Suarga's working material: style catalogs, 185 reference breakdowns, a 37,608-item asset index and 11,736 hooks collected from public videos. It stays private, so `npm run packs` needs the library folders (paths set in `.env`) and does not run from a clean clone. `packs/samples/hooks-sample.tsv` shows the hook bank's columns with five made-up rows.

From a clean clone, without the library and without a key, these run: `npm install`, `npm run typecheck`, the contract schema tests (`node --test test/schema.test.ts`), and the client rules, distillation and local eval tests (`node --test test/rules.test.ts test/distill.test.ts test/local.test.ts`, on a made-up mini library in `test/fixtures/`; `SUARGA_RENDER_SPEC=<suarga>/packages/render-spec` adds the real compile fixtures). The other tests, `npm run f3 -- --skip-model` and `npm run eval -- <model> --report` read `packs/out/library.json`.

### Re-run the eval with your own key

1. `cp .env.example .env` and paste your key as `SUBQ_API_KEY` (from console.subq.ai). `npm run ping` should answer in a few seconds.
2. Put a library in place. With the library folders (set their paths in `.env`, see `packs/sources.ts`): `npm run packs`, then `npm run packs:check` must print the hashes in `packs/manifest.json`. With your own library: write `packs/out/S.txt`, `L.txt`, `XL.txt` and `packs/out/library.json` in the shape `src/library.ts` reads (ids per section); `packs/build.ts` shows how each section's lines are written.
3. One case first: `npm run eval -- subq-savant-1.4 --cases c01` (4 calls, about $0.60 at list price, most of it the 2M and 3.5M calls).
4. The full run: `npm run eval -- subq-savant-1.4 --full --concurrency 5` (80 calls, about 2 hours, $12.02 at list price). If some large calls come back 429, rerun only those with `--retry-errors`.
5. `npm run eval -- subq-savant-1.4 --report` rewrites `eval/RESULTS.md` from `runs/eval/subq-savant-1.4.jsonl`. The plans themselves are saved next to it in `runs/eval/subq-savant-1.4-plans.jsonl`.

Any other OpenAI-compatible model works the same way (next section), as long as its context holds the size you ask for; use `--sizes 32k,200k` for smaller models.

### Switching models

The brain talks to any OpenAI-compatible Chat Completions endpoint. Set in `.env`:

| Variable | Meaning |
|---|---|
| `BRAIN_PROVIDER` | `subq` (default), `openai`, `openrouter`, `gemini`, `custom` |
| `BRAIN_MODEL` | model id (default `subq-savant-1.4`) |
| `BRAIN_BASE_URL`, `BRAIN_API_KEY` | override the endpoint and key |
| `BRAIN_CONTEXT`, `BRAIN_PRICE_IN`, `BRAIN_PRICE_OUT`, `BRAIN_PRICE_CACHED`, `BRAIN_IMAGES` | for a model not in `src/providers.ts` |
| `SUBQ_API_KEY` | Savant key |
| `HOOKS_MIN_X` | minimum view multiple for hooks in the pack |
| `LIBRARY_DIR` | library folder (default `library/` in this repo); the paths below override single parts |
| `CATALOG_DIR` or `CATALOG_GIT_REPO`, `CATALOG_GIT_REF`, `CATALOG_GIT_PATH` | style catalogs, from a folder or from a git ref |
| `TECHNIQUE_MAP`, `TECHNIQUES_JSON`, `FORMATS_JSON` | technique map (Markdown), technique list and format library (JSON) |
| `REF_CORPUS`, `HOOKS_TSV`, `ASSET_INDEX` | reference breakdowns folder, hook bank (TSV), asset index (JSONL) |

`eval` takes the model as its first argument (`npm run eval -- gpt-4.1-mini --cases c01`), `f3` takes `--model <id>`.

## Layout

- `src/` model client, providers, prompt builder, plan checker, fallback, logs
- `src/contracts/` T1 to T6 schemas, instructions and checkers
- `src/rules/` client rules: extraction from comments and the plan checker
- `src/compact-job.ts`, `src/distill.ts`, `src/local.ts`, `src/pack-index.ts` compact prompt, distillation, local model client, ids from the pack index
- `packs/` pack builder, manifest, keyword filter for the 32k size
- `eval/` 20 cases, workspace memory, size tiers, runner, `RESULTS.md`
- `scripts/` ping, probes, F3 run, distillation set
- `test/` unit tests (no API calls)
- `runs/`, `packs/out/` local output, not committed
