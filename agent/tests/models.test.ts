// Which model does which job, that nothing can cost money by accident, and search by meaning.
import assert from "node:assert/strict";
import { test } from "node:test";
import { AiChain, modelsFromEnv, mustBeFree, teamFromEnv, type Model } from "../src/ai.ts";
import { answer } from "../src/answer.ts";
import { Budget, ceiling, ProviderError } from "../src/budget.ts";
import { loadConfig } from "../src/config.ts";
import { Knowledge } from "../src/knowledge.ts";
import { Store } from "../src/limits.ts";
import { combine, Vectors } from "../src/vectors.ts";

const config = loadConfig(new URL("../examples/lampwright-sqlite.json", import.meta.url).pathname);
const k = new Knowledge(config); await k.refresh();
const keys = { GEMINI_API_KEY: "k", GROQ_API_KEY: "k", OPENROUTER_API_KEY: "k" } as NodeJS.ProcessEnv;
const spy = (name: string, does: () => unknown = () => ({ answerable: false, answer: "", quotes: [] })) => { const m = { name, calls: 0, async ask() { m.calls++; return does(); } }; return m; };
const down = (status: number) => () => { throw new ProviderError(status, "no"); };

test("models that could cost money are refused", () => {
  for (const [p, m] of [["openrouter", "openai/gpt-5"], ["openrouter", "nvidia/nemotron-3.5-super-vl"], ["gemini", "gemini-3.5-pro"], ["gemini", "gemini-3.1-pro-preview"]])
    assert.throws(() => mustBeFree(p, m), /not on a free plan/, `${p}:${m}`);
  assert.throws(() => modelsFromEnv({ ...keys, AI_MODELS: "openrouter:anthropic/some-model" }), /not on a free plan/);
  for (const list of Object.values(teamFromEnv(keys))) { assert.ok(list.length >= 3, "every task has at least two backups"); assert.ok(list.every((m) => !m.name.startsWith("paid:"))); }
});

test("the smallest model never answers customers: it got a cancellation rule wrong", () => {
  const team = teamFromEnv(keys), has = (l: Model[]) => l.some((m) => m.name.includes("gpt-oss-20b"));
  assert.deepEqual([has(team.answer), has(team.messy), has(team.words)], [false, false, true]);
});

test("the paid model needs all three settings, goes first with free ones behind it, and has a daily ceiling", () => {
  assert.throws(() => modelsFromEnv({ ...keys, PAID_AI_KEY: "k" }), /set all three/);
  const names = modelsFromEnv({ ...keys, PAID_AI_KEY: "k", PAID_AI_URL: "https://ai.example/v1/chat/completions", PAID_AI_MODEL: "best" }).map((m) => m.name);
  assert.equal(names[0], "paid:best"); assert.ok(names.length > 3); assert.equal(ceiling("paid:best").day, 200);
  assert.deepEqual(modelsFromEnv({}), []);
});

test("everyday and messy questions go to different models", async () => {
  const everyday = spy("gemini:a"), messy = spy("groq:b"), words = spy("groq:c"), ai = () => new AiChain({ answer: [everyday], messy: [messy], words: [words] });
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
