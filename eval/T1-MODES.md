## T1 speed by mode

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

Findings:

- Reasoning, not context, sets T1's time on pack S. Telling the model to decide directly cut reasoning from 10,701-16,045 tokens to 1,627-2,088 and time from 212-253 s to 37-62 s; both plans passed the checker. But on c03 it made 12 picks instead of 25 and broke one client rule (2 of 12 on-screen texts over 3 words). **"full" stays the default T1 mode: plan quality comes before speed.** "direct" is kept as an option (`mode: T1_MODES.direct`).
- `reasoning_effort` has no level below `low` and reasoning cannot be switched off (SubQ docs). `max_tokens` caps reasoning and answer together; it does not make the model reason less, it cuts the reply (lean c03: 6,000 reasoning tokens, no answer).
- Splitting the transcript was slower: each part still reasons over the whole job, and the slowest part sets the time.
- Prefix cache: our prompt bytes are identical up to the job (hits reach 75,648 tokens, through the shared transcript text), yet only about half of the calls hit, at random, with gaps from 0 s to 13 min and also between parallel calls started 3 s apart. SubQ documents no cache key or sticky routing, so the misses are on the provider's side. A hit saves cost ($0.0068 per pack-S call at list price), not time: reading 75k tokens takes 3-15 s either way.
