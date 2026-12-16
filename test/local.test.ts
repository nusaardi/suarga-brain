import assert from "node:assert/strict";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { compactCatalog, compactMessages, compactText, grammarSafe } from "../src/compact-prompt.ts";
import { parseCompact, serializeCompact } from "../src/contracts/t1-compact.ts";
import { fallbackPlan } from "../src/fallback.ts";
import { compactGrammar, compactLineErrors } from "../src/grammar.ts";
import { compactPrompt, jobText } from "../src/plan.ts";
import { isLocalHost, localModel } from "../src/providers.ts";
import { localReport, runLocalEval, type LocalRow } from "../eval/local.ts";
import { PLANTED_RULES } from "../eval/workspace.ts";
import { c01, cases, lib, S, scopeS } from "./helpers.ts";

test("local provider: LOCAL_* settings, no key needed, free", () => {
  assert.throws(() => localModel({}), /LOCAL_BASE_URL is not set/);
  const m = localModel({ LOCAL_BASE_URL: "http://127.0.0.1:8080/v1/" });
  assert.equal(m.baseUrl, "http://127.0.0.1:8080/v1");
  assert.equal(m.model.id, "local");
  assert.equal(m.apiKey, "");
  assert.equal(m.model.context, 32_768);
  assert.deepEqual(m.model.price, { in: 0, cachedIn: 0, out: 0 });
  const n = localModel({ LOCAL_BASE_URL: "http://192.168.1.20:8000/v1", LOCAL_MODEL: "qwen3-4b", LOCAL_API_KEY: "k", LOCAL_CONTEXT: "8192" });
  assert.deepEqual([n.model.id, n.apiKey, n.model.context], ["qwen3-4b", "k", 8192]);
});

test("local provider: only a local host unless remote is allowed", () => {
  for (const h of ["127.0.0.1", "[::1]", "localhost", "10.0.0.5", "172.20.1.1", "192.168.1.20", "box.local", "host.docker.internal"]) assert.ok(isLocalHost(h), h);
  for (const h of ["172.32.0.1", "8.8.8.8", "api.subq.ai", "192.169.0.1"]) assert.ok(!isLocalHost(h), h);
  const remote = { LOCAL_BASE_URL: "https://api.subq.ai/v1" };
  assert.throws(() => localModel(remote), /host api\.subq\.ai is not local/);
  assert.throws(() => localModel({ LOCAL_BASE_URL: "not a url" }), /is not a URL/);
  assert.equal(localModel(remote, undefined, { allowRemote: true }).baseUrl, "https://api.subq.ai/v1");
  assert.equal(localModel({ ...remote, LOCAL_ALLOW_REMOTE: "1" }).baseUrl, "https://api.subq.ai/v1");
  assert.equal(localModel({ LOCAL_BASE_URL: "http://[::1]:8080/v1" }).baseUrl, "http://[::1]:8080/v1");
});

test("compact data: texts cleaned, every fallback plan passes the grammar check", () => {
  assert.equal(compactText(' say  "no" \\ twice ', 60), "say 'no' / twice");
  assert.equal(compactText("one two three four", 9), "one two");
  for (const c of cases) {
    const { ids } = compactCatalog(lib, c.style, S, scopeS);
    const safe = grammarSafe({ ...fallbackPlan(lib, scopeS, c.style, c.words), memory_used: ['keep "it" short'] }, ids).plan;
    const txt = serializeCompact(safe);
    assert.deepEqual(compactLineErrors(txt, ids), [], c.id);
    assert.deepEqual(parseCompact(txt).plan, safe, c.id);
  }
  const { ids } = compactCatalog(lib, c01.style, S, scopeS);
  const errs = compactLineErrors(`style ${c01.style}\nformat nope\n3 o made-up "x"\n4 o ${ids.objects[0]} "${"a".repeat(61)}"\n`, ids);
  assert.ok(errs.some((e) => /line 2: expected a format id/.test(e)));
  assert.ok(errs.some((e) => /line 3: o made-up is not allowed/.test(e)));
  assert.ok(errs.some((e) => /line 4: not a grammar pick line/.test(e)));
  const dropped = grammarSafe({ ...fallbackPlan(lib, scopeS, c01.style, c01.words), picks: [{ word_i: 0, end_i: 0, kind: "object", id: "matriks-2x2", text: "", ref: "r1" }] }, ids);
  assert.deepEqual(dropped.dropped, ["object matriks-2x2"]);
});

test("compact prompt: catalog as system prefix, rules as explicit lines", () => {
  const cat = compactCatalog(lib, c01.style, S, scopeS);
  assert.match(cat.text, new RegExp(`^STYLE ${c01.style}`));
  assert.ok(cat.ids.refs.length === 0);
  const [system, user] = compactMessages({ catalog: cat.text, rules: PLANTED_RULES, job: "JOB TEXT" });
  assert.equal(system!.content, cat.text);
  assert.match(user!.content, /Client rules[\s\S]*at most 3 words[\s\S]*=== TASK ===[\s\S]*Answer in lines[\s\S]*=== JOB ===\nJOB TEXT/);
});

/** A loopback OpenAI-compatible server that streams the given replies in order. */
async function fakeServer(replies: string[]) {
  const seen: { body: Record<string, unknown>; headers: IncomingHttpHeaders }[] = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      seen.push({ body: JSON.parse(raw), headers: req.headers });
      const text = replies[Math.min(seen.length - 1, replies.length - 1)]!;
      res.writeHead(200, { "content-type": "text/event-stream" });
      for (const piece of text.match(/[\s\S]{1,40}/g) ?? []) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 1234, completion_tokens: 56 } })}\n\n`);
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  return { url, seen, close: () => new Promise<void>((r) => server.close(() => r())) };
}

test("local eval: compact mode over a fake server, grammar sent, same checker", async () => {
  const { ids } = compactCatalog(lib, c01.style, S, scopeS);
  const good = serializeCompact(grammarSafe(fallbackPlan(lib, scopeS, c01.style, c01.words), ids).plan);
  const srv = await fakeServer([good]);
  try {
    const rows = await runLocalEval({ model: localModel({ LOCAL_BASE_URL: srv.url, LOCAL_MODEL: "qwen-test" }), cases: [c01], lib, library: S, rules: PLANTED_RULES, log: false });
    assert.equal(srv.seen.length, 1);
    const { body, headers } = srv.seen[0]!;
    assert.equal(body.model, "qwen-test");
    assert.equal(body.response_format, undefined);
    assert.equal(body.grammar, compactGrammar(ids));
    assert.equal(headers.authorization, undefined);
    const messages = body.messages as { role: string; content: string }[];
    assert.match(messages[0]!.content, /^STYLE /);
    assert.match(messages[1]!.content, /Client rules/);
    assert.equal(rows[0]!.passFirst, true, rows[0]!.errors.join("; "));
    assert.equal(rows[0]!.source, "model");
    assert.equal(rows[0]!.promptTokens, 1234);
    assert.equal(rows[0]!.prefs.length, 4);
  } finally {
    await srv.close();
  }
});

test("local eval: unreadable lines fail attempt 1, the retry sees why", async () => {
  const { ids } = compactCatalog(lib, c01.style, S, scopeS);
  const good = serializeCompact(grammarSafe(fallbackPlan(lib, scopeS, c01.style, c01.words), ids).plan);
  const srv = await fakeServer(["Sure! Here is the plan:\nstyle x", good]);
  try {
    const rows = await runLocalEval({ model: localModel({ LOCAL_BASE_URL: srv.url }), cases: [c01], lib, library: S, rules: [], grammar: false, log: false });
    assert.equal(srv.seen.length, 2);
    assert.equal(srv.seen[0]!.body.grammar, undefined);
    assert.match(rows[0]!.errors[0]!, /compact lines not readable: line 1: not a pick line/);
    assert.equal(rows[0]!.passFirst, false);
    assert.equal(rows[0]!.source, "model");
    const retry = (srv.seen[1]!.body.messages as { content: string }[])[1]!.content;
    assert.match(retry, /rejected by the checker[\s\S]*not a pick line/);
  } finally {
    await srv.close();
  }
});

test("same prompt and grammar in training data and in the local eval", async () => {
  let seen: { messages: unknown; grammar: string } | undefined;
  await runLocalEval({
    model: localModel({ LOCAL_BASE_URL: "http://127.0.0.1:9/v1" }),
    cases: [c01],
    lib,
    library: S,
    rules: PLANTED_RULES,
    attempts: 1,
    writer: (_c, grammar) => async (messages) => {
      seen = { messages, grammar };
      return { plan: null, error: "stub" };
    },
  });
  const job = { id: c01.id, style: c01.style, words: c01.words };
  const p = compactPrompt({ job, library: S, lib, rules: PLANTED_RULES });
  assert.deepEqual(seen?.messages, p.messages);
  assert.equal(seen?.grammar, compactGrammar(p.ids));
  assert.deepEqual(p.ids, compactCatalog(lib, c01.style, S, scopeS).ids);
  assert.deepEqual(p.messages, compactMessages({ catalog: compactCatalog(lib, c01.style, S, scopeS).text, rules: PLANTED_RULES, job: jobText(job) }));
});

test("local report: pass@1 and client rules against Savant 200k", () => {
  const pref = (ok: boolean) => ({ id: "r", applies: true, ok, detail: "" });
  const local: LocalRow[] = [
    { at: "", model: "m", case: "c01", style: "ali-abdaal", passFirst: true, source: "model", attempts: 1, errors: [], picks: 9, prefs: [pref(true), pref(true)], promptTokens: 0, completionTokens: 0, totalS: 4 },
    { at: "", model: "m", case: "c02", style: "brooks", passFirst: false, source: "fallback", attempts: 2, errors: ["bad | id"], picks: 3, prefs: [pref(false)], promptTokens: 0, completionTokens: 0, totalS: 6 },
  ];
  const savant = [
    { case: "c01", tier: "200k", passFirst: true, prefs: [pref(true)], totalS: 100 },
    { case: "c01", tier: "2M", passFirst: false, prefs: [], totalS: 300 },
    { case: "c02", tier: "200k", passFirst: true, prefs: [pref(true), pref(false)], totalS: 120 },
  ];
  const md = localReport(local, savant, "m");
  assert.match(md, /\| m \(compact\) \| 2 \| 50% \| 2\/3 \| 5 s \|/);
  assert.match(md, /\| subq-savant-1.4 \(200k\) \| 2 \| 100% \| 2\/3 \| 110 s \|/);
  assert.match(md, /\| c02 \| brooks \| no \| 0\/1 \| yes \| 1\/2 \| bad \/ id \|/);
});
