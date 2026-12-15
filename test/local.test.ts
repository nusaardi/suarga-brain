// Local eval harness (src/local.ts, eval/local.ts) against a fake OpenAI-compatible server on 127.0.0.1.
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { compactMessages, styleCatalog } from "../src/compact-job.ts";
import { compactGrammar, styleIds } from "../src/grammar.ts";
import { isLocalHost, localChat, localConfig, runLocal, type LocalConfig } from "../src/local.ts";
import { libraryFromIndex } from "../src/pack-index.ts";
import { extractRules } from "../src/rules/extract.ts";
import { wordsFromText } from "../src/transcript.ts";
import { clientComments } from "../eval/workspace.ts";
import { summary, toRow } from "../eval/local.ts";
import { MINI_CATALOGS, MINI_INDEX } from "./fixtures/mini-library.ts";

const ctx = libraryFromIndex(MINI_INDEX, MINI_CATALOGS);
const words = wordsFromText("Lumen saves you ten hours a week. Here is how it works. Start with one list, then add a second list.", 7);
const job = { id: "j1", style: "demo-a", words, rules: extractRules(clientComments()) };
const GOOD = 'style demo-a\nformat listicle\nhook H1\n0 o title "Lumen"\n2-4 o number "ten hours"\n7-9 t push-in\n13-16 o label "one list"\n';

type Reply = { status?: number; body: unknown } | ((req: Record<string, unknown>) => { status?: number; body: unknown });
async function fakeServer(replies: Reply[]) {
  const seen: Record<string, unknown>[] = [];
  const auth: (string | undefined)[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => {
      const body = JSON.parse(data) as Record<string, unknown>;
      seen.push(body);
      auth.push(req.headers.authorization);
      const r = replies[Math.min(seen.length - 1, replies.length - 1)]!;
      const out = typeof r === "function" ? r(body) : r;
      res.writeHead(out.status ?? 200, { "content-type": "application/json" });
      res.end(typeof out.body === "string" ? out.body : JSON.stringify(out.body));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  const cfg: LocalConfig = localConfig({ LOCAL_BASE_URL: `http://127.0.0.1:${port}/v1/`, LOCAL_MODEL: "mini-4b", LOCAL_MAX_TOKENS: "900" });
  return { cfg, seen, auth, close: () => new Promise<void>((r) => server.close(() => r())) };
}
const answer = (content: string, finish = "stop") => ({ body: { choices: [{ message: { content }, finish_reason: finish }], usage: { prompt_tokens: 1200, completion_tokens: 80 } } });

test("config: local endpoints only, defaults, overrides", () => {
  assert.throws(() => localConfig({}), /LOCAL_BASE_URL is not set/);
  assert.throws(() => localConfig({ LOCAL_BASE_URL: "https://api.openai.com/v1" }), /api.openai.com is not local/);
  assert.equal(localConfig({ LOCAL_BASE_URL: "https://api.example.com/v1" }, { allowRemote: true }).baseUrl, "https://api.example.com/v1");
  assert.deepEqual(localConfig({ LOCAL_BASE_URL: "http://localhost:8080/v1/" }), { baseUrl: "http://localhost:8080/v1", model: "local", apiKey: "", grammarField: "grammar", maxTokens: 1500, timeoutMs: 300_000, temperature: 0 });
  const c = localConfig({ LOCAL_BASE_URL: "http://192.168.1.20:8000/v1", LOCAL_GRAMMAR_FIELD: "guided_grammar", LOCAL_API_KEY: "k", LOCAL_TEMPERATURE: "0.2", LOCAL_TIMEOUT_MS: "x" });
  assert.deepEqual([c.grammarField, c.apiKey, c.temperature, c.timeoutMs], ["guided_grammar", "k", 0.2, 300_000]);
  for (const h of ["127.0.0.1", "[::1]", "10.0.0.5", "172.20.1.1", "box.local", "host.docker.internal"]) assert.ok(isLocalHost(h), h);
  for (const h of ["172.32.0.1", "8.8.8.8", "api.subq.ai", "192.169.0.1"]) assert.ok(!isLocalHost(h), h);
});

test("compact mode: grammar in the request, answer parsed and held to the checker and the client rules", async () => {
  const s = await fakeServer([answer(GOOD)]);
  try {
    const r = await runLocal(s.cfg, job, ctx);
    assert.equal(r.ok, true);
    assert.equal(r.passFirst, true);
    const req = s.seen[0]!;
    assert.equal(req.model, "mini-4b");
    assert.equal(req.max_tokens, 900);
    assert.equal(req.stream, false);
    assert.equal(req.temperature, 0);
    assert.equal(req.grammar, compactGrammar(styleIds(ctx.lib, "demo-a", ctx.scope, { refs: false })));
    assert.match(String(req.grammar), /^root ::= "style demo-a\\n" format hook\? mem\{0,20\} pick\{1,80\}$/m);
    assert.doesNotMatch(String(req.grammar), /refid|broll|flash-frame/);
    assert.deepEqual(req.messages, compactMessages({ job, rules: job.rules, catalog: styleCatalog(ctx.lib, "demo-a", ctx.scope) }));
    assert.equal(s.auth[0], undefined, "no key, no header");
    const a = r.attempts[0]!;
    assert.deepEqual(a.errors, []);
    assert.equal(a.plan!.picks.length, 4);
    assert.deepEqual(a.rules.map((x) => [x.rule.kind, x.applies, x.ok]), [["must_show", true, true], ["no_flash", true, true], ["banned_word", false, true], ["max_words", true, true]]);
    const row = toRow("mini-4b", job, "compact", r);
    assert.deepEqual([row.passFirst, row.picks, row.promptTokens, row.completionTokens, row.answer], [true, 4, 1200, 80, GOOD]);
    assert.match(summary([row]), /^cases 1: pass@1 100%, passed after retries 100%, answers that did not parse 0, client rules followed 3\/3/);
  } finally {
    await s.close();
  }
});

test("a rejected answer is retried with its errors; the row keeps the first attempt", async () => {
  const bad = 'style demo-a\nformat listicle\n0-6 o title "Lumen saves you ten hours"\n2 o number "banana"\nnot a pick\n';
  const s = await fakeServer([answer(bad), (req) => answer(String((req.messages as { content: string }[])[1]!.content).includes("banana") ? GOOD : bad)]);
  try {
    const r = await runLocal({ ...s.cfg, grammarField: "guided_grammar", apiKey: "k" }, job, ctx, { attempts: 2 });
    assert.deepEqual([r.ok, r.passFirst, r.attempts.length], [true, false, 2]);
    const e = r.attempts[0]!.errors.join("\n");
    assert.match(e, /line 5: not a pick line/);
    assert.match(e, /pick 2 \(object number\): on-screen words not spoken here: "banana"/);
    assert.match(e, /client rule max_words 3/);
    assert.match(String((s.seen[1]!.messages as { content: string }[])[1]!.content), /Your previous plan was rejected\. Fix these[\s\S]*- line 5: not a pick line/);
    assert.ok("guided_grammar" in s.seen[0]! && !("grammar" in s.seen[0]!));
    assert.equal(s.auth[0], "Bearer k");
    const row = toRow("mini-4b", job, "compact", r);
    assert.deepEqual([row.passFirst, row.ok, row.attempts], [false, true, 2]);
    assert.match(summary([row]), /pass@1 0%, passed after retries 100%, answers that did not parse 1[\s\S]*\n {2}j1 demo-a: line 5: not a pick line/);
  } finally {
    await s.close();
  }
});

test("server errors, cut-off answers and empty answers fail cleanly", async () => {
  const s = await fakeServer([{ status: 500, body: "boom" }, answer(GOOD.slice(0, 40), "length"), answer("")]);
  try {
    const r = await runLocal(s.cfg, job, ctx, { attempts: 3 });
    assert.equal(r.ok, false);
    assert.match(r.attempts[0]!.errors[0]!, /^HTTP 500: boom/);
    assert.deepEqual(r.attempts[1]!.parseErrors.slice(0, 1), ["reply cut off (finish_reason=length)"]);
    assert.deepEqual(r.attempts[2]!.parseErrors, ["missing the style line", "no pick lines"]);
    assert.equal(r.attempts[2]!.plan, null);
    await assert.rejects(runLocal(s.cfg, job, ctx, { mode: "json" as never }), /mode json is not one of compact/);
    const down = await localChat({ ...s.cfg, baseUrl: "http://127.0.0.1:9/v1", timeoutMs: 2000 }, []);
    assert.ok(down.error);
    assert.equal(summary([]), "no rows");
  } finally {
    await s.close();
  }
});
