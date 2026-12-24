// Which model does which job, that nothing can cost money by accident, and search by meaning.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { AiChain, modelsFromEnv, mustBeFree, PLATFORMS, readJson, realKey, teamFromEnv, type Model } from "../src/ai.ts";
import { answer } from "../src/answer.ts";
import { Budget, ceiling, ProviderError } from "../src/budget.ts";
import { loadConfig } from "../src/config.ts";
import { Knowledge } from "../src/knowledge.ts";
import { Store } from "../src/limits.ts";
import { combine, Vectors } from "../src/vectors.ts";

const config = loadConfig(new URL("../examples/lampwright-sqlite.json", import.meta.url).pathname);
const k = new Knowledge(config); await k.refresh();
const keys = { GEMINI_API_KEY: "test-key-1", GROQ_API_KEY: "test-key-2", OPENROUTER_API_KEY: "test-key-3" } as NodeJS.ProcessEnv;
const spy = (name: string, does: () => unknown = () => ({ answerable: false, answer: "", quotes: [] })) => { const m = { name, calls: 0, async ask() { m.calls++; return does(); } }; return m; };
const down = (status: number) => () => { throw new ProviderError(status, "no"); };

test("models that could cost money are refused", () => {
  for (const [p, m] of [["openrouter", "openai/gpt-5"], ["openrouter", "nvidia/nemotron-3.5-super-vl"], ["gemini", "gemini-3.5-pro"], ["gemini", "gemini-3.1-pro-preview"], ["cloudflare", "@cf/zai-org/glm-5.3"], ["zai", "glm-5.3"], ["requesty", "openai/gpt-5"]])
    assert.throws(() => mustBeFree(p, m), /not on a free plan/, `${p}:${m}`);
  assert.throws(() => modelsFromEnv({ ...keys, AI_MODELS: "openrouter:anthropic/some-model" }), /not on a free plan/);
  for (const list of Object.values(teamFromEnv(keys))) { assert.ok(list.length >= 3, "every task has at least two backups"); assert.ok(list.every((m) => !m.name.startsWith("paid:"))); }
});

test("the GPT-OSS models never answer customers: they got a cancellation rule wrong", () => {
  const team = teamFromEnv(keys), has = (l: Model[]) => l.some((m) => m.name.includes("gpt-oss"));
  assert.deepEqual([has(team.answer), has(team.messy), has(team.words)], [false, false, true]); assert.equal(has(team.hard), false);
});

test("the paid model needs all three settings, goes first with free ones behind it, and has a daily ceiling", () => {
  assert.throws(() => modelsFromEnv({ ...keys, PAID_AI_KEY: "k" }), /set all three/);
  const names = modelsFromEnv({ ...keys, PAID_AI_KEY: "k", PAID_AI_URL: "https://ai.example/v1/chat/completions", PAID_AI_MODEL: "best" }).map((m) => m.name);
  assert.equal(names[0], "paid:best"); assert.ok(names.length > 3); assert.equal(ceiling("paid:best").day, 200);
  assert.deepEqual(modelsFromEnv({}), []);
});

test("everyday and messy questions go to different models", async () => {
  const everyday = spy("gemini:a"), messy = spy("groq:b"), words = spy("groq:c"), ai = () => new AiChain({ answer: [everyday], messy: [messy], hard: [messy], words: [words] });
  await answer("Do you have a showroom in Mumbai?", [], k, config, ai()); assert.deepEqual([everyday.calls, messy.calls], [1, 0]);
  await answer("hii i orderd 2 lmp last weak n 1 is brokn wen it cam wat shud i do plz", [], k, config, ai()); assert.deepEqual([everyday.calls, messy.calls], [1, 1]);
});

test("when several models are full or down, the question still reaches one that works", async () => {
  const list = [spy("a", down(429)), spy("b", down(503)), spy("c", down(500)), spy("d", down(401)), spy("e", () => ({ ok: true }))];
  const reply = await new AiChain(list).ask("s", "u", (r) => r);
  assert.equal(reply?.model, "e"); assert.ok(list.every((m) => m.calls === 1));
});

test("after a rejected answer the second opinion comes from another maker", async () => {
  const a = spy("gemini:one"), b = spy("gemini:two"), c = spy("groq:qwen/x"), order: string[] = [];
  for (const m of [a, b, c]) { const ask = m.ask; m.ask = async () => { order.push(m.name); return ask(); }; }
  await new AiChain([a, b, c]).ask("s", "u", () => null); assert.deepEqual(order, ["gemini:one", "groq:qwen/x", "gemini:two"]);
});

test("misspelled price questions are still calculated by code", async () => {
  const m = spy("m"), r = await answer("wats ur cheepest lamp", [], k, config, new AiChain([m]));
  assert.match((await answer("anything cheaper than 3000", [], k, config, new AiChain([m]))).text, /2 products match/);
  assert.equal(r.how, "calculated"); assert.match(r.text, /Kulfi Night Light/); assert.equal(m.calls, 0);
});

/** Stands in for the real model: one direction per first letter, so results are predictable. */
const fake = () => { const f = { texts: 0, embed: async (t: string[]) => { f.texts += t.length; const out = new Float32Array(t.length * 384); t.forEach((x, i) => { out[i * 384 + x.replace(/^(query|passage): /, "").toLowerCase().charCodeAt(0) % 384] = 1; }); return out; } }; return f; };
const chunk = (id: number, title: string) => ({ id, title, heading: "", text: "text", url: `http://x/${id}`, kind: "page" }) as any;

test("vectors: finds the closest, only works through changed passages, and forgets removed ones", async () => {
  const db = new Store(":memory:").db, f = fake(), v = new Vectors(db, f.embed);
  assert.equal(v.ready, false);
  await v.index([chunk(1, "Apple"), chunk(2, "Banana")]); assert.equal(f.texts, 2); assert.equal((await v.search("bread"))[0].chunk.id, 2);
  f.texts = 0; await v.index([chunk(1, "Apple"), chunk(2, "Cherry")]); assert.equal(f.texts, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM vectors").get()!.n, 2);
  f.texts = 0; await new Vectors(db, f.embed).index([chunk(1, "Apple"), chunk(2, "Cherry")]); assert.equal(f.texts, 0, "a restart reuses them");
});

test("a page both searches like comes first", () => {
  const [a, b, c] = [1, 2, 3].map((i) => chunk(i, `t${i}`)), hit = (x: any) => ({ chunk: x, score: 1, coverage: 1 });
  assert.equal(combine([hit(a), hit(b)] as any, [{ chunk: b }, { chunk: c }])[0].chunk.id, 2);
});

test("if search by meaning breaks, word search answers", async () => {
  const v = new Vectors(new Store(":memory:").db, fake().embed), own = Object.assign(Object.create(Object.getPrototypeOf(k)), k); await v.index(k.index.chunks);
  v.search = async () => { throw new Error("broken"); }; own.vectors = v;
  assert.match((await answer("Can I pay by UPI", [], own, config, new AiChain([]))).text, /UPI/);
});

const CLAUDE_KEY = "sk-ant-test-0000000000";
/** Stands in for Anthropic's servers, so that these tests cost nothing. */
async function fakeClaude(does: (model: string) => { status?: number; stop?: string; text?: string }, run: (url: string, seen: { path: string; body: any }[]) => Promise<void>) {
  const seen: { path: string; body: any }[] = [];
  const server = createServer(async (req, res) => {
    let s = ""; for await (const p of req) s += p;
    const body = s ? JSON.parse(s) : null, { status = 200, stop = "end_turn", text = "{}" } = does(body?.model ?? "list");
    seen.push({ path: req.url!, body });
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(status !== 200 ? { type: "error", error: { type: "x", message: "no" } } : body ? { id: "m", type: "message", role: "assistant", model: body.model, stop_reason: stop, content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text }], usage: { input_tokens: 1, output_tokens: 1 } } : { data: [], has_more: false }));
  });
  await new Promise<void>((r) => server.listen(0, r));
  try { await run(`http://127.0.0.1:${(server.address() as { port: number }).port}`, seen); } finally { server.closeAllConnections(); server.close(); }
}
const GOOD = JSON.stringify({ check: "c", answerable: true, answer: "yes", quotes: [] });

test("an empty or placeholder Claude key changes nothing: the free team does the work", () => {
  for (const v of ["", " ", "null", "undefined", "your-key-here", "[API_KEY]", "<paste your key>", "sk-ant-your-key"]) {
    assert.equal(realKey(v), "", v);
    assert.ok(Object.values(teamFromEnv({ ...keys, ANTHROPIC_API_KEY: v })).flat().every((m) => !m.name.startsWith("claude:")), v);
  }
});

test("with a Claude key every job goes to Claude first, harder jobs to the stronger model, and the free team stays behind it", () => {
  const team = teamFromEnv({ ...keys, ANTHROPIC_API_KEY: CLAUDE_KEY });
  assert.deepEqual([team.words[0].name, team.answer[0].name, team.hard[0].name], ["claude:claude-haiku-5-5", "claude:claude-sonnet-5-6", "claude:claude-opus-5-6"]);
  for (const list of Object.values(team)) assert.ok(list.filter((m) => !m.name.startsWith("claude:")).length >= 3);
});

test("Claude is asked for exactly our format, and its reply is read past the thinking", async () => {
  await fakeClaude(() => ({ text: GOOD }), async (url, seen) => {
    const reply = await new AiChain(teamFromEnv({ ANTHROPIC_API_KEY: CLAUDE_KEY, ANTHROPIC_BASE_URL: url })).ask("s", "u", (r: any) => r.answer);
    assert.deepEqual(reply, { result: "yes", model: "claude:claude-sonnet-5-6" });
    assert.equal(seen[0].body.output_config.format.type, "json_schema"); assert.equal(seen[0].body.output_config.format.schema.additionalProperties, false);
    assert.ok(!("temperature" in seen[0].body), "current Claude models refuse it");
  });
});

test("no credit, a refused key, a cut-off reply or a refusal: the free model answers the same question, and Claude rests", async () => {
  for (const bad of [{ status: 401 }, { status: 402 }, { status: 400 }, { status: 529 }, { stop: "max_tokens", text: '{"che' }, { stop: "refusal", text: "" }]) await fakeClaude(() => bad, async (url) => {
    const budget = new Budget(), free = spy("gemini:free", () => ({ answer: "free" })), chain = () => new AiChain([...modelsFromEnv({ ANTHROPIC_API_KEY: CLAUDE_KEY, ANTHROPIC_BASE_URL: url }), free], { budget });
    assert.equal((await chain().ask("s", "u", (r: any) => r.answer))?.model, "gemini:free", JSON.stringify(bad));
    if (bad.status && bad.status < 500) assert.ok(budget.readyIn("claude:claude-sonnet-5-6") > 30 * 60_000, "not tried again for every visitor");
  });
});

test("a wrong key is found at the start, before any visitor waits for it", async () => {
  await fakeClaude(() => ({ status: 401 }), async (url, seen) => {
    const ai = new AiChain(teamFromEnv({ ANTHROPIC_API_KEY: CLAUDE_KEY, ANTHROPIC_BASE_URL: url })); await ai.checkKeys();
    assert.equal(ai.available, false); assert.deepEqual(seen.map((s) => s.path.split("?")[0]), ["/v1/models"], "checking costs nothing");
  });
  await fakeClaude(() => ({ status: 500 }), async (url) => {
    const ai = new AiChain(teamFromEnv({ ANTHROPIC_API_KEY: CLAUDE_KEY, ANTHROPIC_BASE_URL: url })); await ai.checkKeys();
    assert.equal(ai.available, true, "a passing fault is not a wrong key");
  });
});

test("questions with conditions go to the most capable model", async () => {
  const everyday = spy("gemini:a"), hard = spy("groq:b"), ai = () => new AiChain({ answer: [everyday], messy: [everyday], hard: [hard], words: [everyday] });
  await answer("What happens if my lamp arrives broken?", [], k, config, ai()); assert.equal(hard.calls, 1);
  await answer("Do you have a showroom in Mumbai?", [], k, config, ai()); assert.equal(hard.calls, 1);
});

test("the new free platforms are called at the right address with their own settings", async () => {
  const real = globalThis.fetch, calls: { url: string; auth: string; body: any }[] = [];
  globalThis.fetch = (async (url: any, init: any) => { calls.push({ url: String(url), auth: init.headers.authorization, body: JSON.parse(init.body) }); return new Response(JSON.stringify({ choices: [{ message: { content: `Here it is:\n\`\`\`json\n${GOOD}\n\`\`\`` } }] })); }) as typeof fetch;
  try {
    for (const m of modelsFromEnv({ CLOUDFLARE_ACCOUNT_ID: "acc-12345678", CLOUDFLARE_API_TOKEN: "tok-12345678", ZAI_API_KEY: "zai-12345678", REQUESTY_API_KEY: "req-12345678" })) assert.equal(((await m.ask("s", "u", AbortSignal.timeout(1000))) as any).answer, "yes", m.name);
  } finally { globalThis.fetch = real; }
  assert.deepEqual(calls.map((c) => [new URL(c.url).host, c.auth]), [["api.cloudflare.com", "Bearer tok-12345678"], ["api.cloudflare.com", "Bearer tok-12345678"], ["router.requesty.ai", "Bearer req-12345678"], ["api.z.ai", "Bearer zai-12345678"]]);
  assert.deepEqual(calls[0].body.chat_template_kwargs, { enable_thinking: false }, "thinking takes longer than visitors wait");
  assert.match(calls[0].url, /accounts\/acc-12345678\/ai\/v1/); assert.deepEqual(calls[3].body.thinking, { type: "disabled" }); assert.ok(!("response_format" in calls[2].body));
  assert.deepEqual(modelsFromEnv({ CLOUDFLARE_API_TOKEN: "tok-12345678" }), [], "both Cloudflare values are needed");
  for (const p of PLATFORMS) assert.match(p.link, /^https:\/\//);
  for (const m of modelsFromEnv(keys)) assert.ok(ceiling(m.name).day <= 500, `${m.name} has a ceiling`);
  assert.deepEqual(readJson({ a: 1 }), { a: 1 }); assert.throws(() => readJson("no json here"));
});
