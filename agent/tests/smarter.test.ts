// Questions about the site itself, voting between models, the visitor's own figures, and an "I don't know" that helps.
import assert from "node:assert/strict";
import { test } from "node:test";
import { AiChain, type Model } from "../src/ai.ts";
import { answer } from "../src/answer.ts";
import { Budget } from "../src/budget.ts";
import { loadConfig } from "../src/config.ts";
import { Knowledge } from "../src/knowledge.ts";
import { wantsOverview } from "../src/overview.ts";

const config = loadConfig(new URL("../examples/lampwright-sqlite.json", import.meta.url).pathname);
const k = new Knowledge(config); await k.refresh();
const no = (name: string): Model => ({ name, ask: async () => ({ answerable: false, answer: "", quotes: [] }) });
const says = (name: string, text: string, quote: string): Model => ({ name, async ask(_s, user) { const id = [...user.matchAll(/\[(E\d+)\] ([\s\S]*?)(?=\n\n)/g)].find((x) => x[2].includes(quote))?.[1] ?? "E1"; return { answerable: true, answer: text, quotes: [{ id, quote }] }; } });
const ask = (q: string, ...m: Model[]) => answer(q, [], k, config, new AiChain(m));

test("'how the site work' and its many spellings describe the site, without AI", async () => {
  for (const q of ["how the site work", "How does this website work?", "how dose the webiste works", "what do you sell", "wat is this site about", "what can i buy here on this shop".replace("what can i buy here on", "tell me about"), "ye site kaise kaam karti hai", "how to use this website"]) {
    const r = await ask(q); assert.equal(r.kind, "answer", q); assert.match(r.text, /8 in total.*₹1,450/s, q); assert.match(r.text, /Returns and refunds/); assert.ok(r.sources.length > 1);
  }
  assert.match((await ask("who are you")).text, /automated assistant.*not a person/s);
});

test("questions about a product or policy are not mistaken for questions about the site", () => {
  for (const q of ["how does the warranty work", "how do returns work", "what do you do with broken lamps", "how does the tiffin desk lamp work", "do you sell spare parts", "what is the shop's phone number", "how to clean the shade", "how do i return a lamp"]) assert.equal(wantsOverview(q), null, q);
});

test("one model that gives up does not end the search; two do", async () => {
  const q = "my cousin stays in Dubai will you deliver there", right = says("groq:qwen/b", "No, we do not ship to other countries at the moment.", "We do not ship to other countries at the moment."), again = { ...right, name: "groq:openai/gpt-c" };
  assert.equal((await ask(q, no("gemini:a"), right, again)).how, "ai");
  assert.equal((await ask(q, no("gemini:a"), no("groq:qwen/b"), right)).kind, "unknown");
  assert.equal((await ask(q, no("gemini:a"), right)).kind, "unknown", "one against one is not enough");
});

test("the visitor's own figures: right sums pass when two models agree, wrong sums and claimed discounts never do", async () => {
  const wrap = "Gift wrapping costs ₹100 per lamp", chunk = k.index.chunks.find((c) => /₹100/.test(c.text) && /wrap/i.test(c.text))!;
  const quote = chunk.text.split(/(?<=[.])\s/).find((s) => s.includes("₹100"))!, q = "wrapping for 3 lamps, how much extra";
  const both = (t: string) => [says("gemini:a", t, quote), says("groq:qwen/b", t, quote)];
  assert.equal((await ask(q, ...both(`${wrap}, so 3 lamps cost ₹300.`))).how, "ai");
  assert.notEqual((await ask(q, both(`${wrap}, so 3 lamps cost ₹300.`)[0])).how, "ai", "a sum by one model alone");
  assert.notEqual((await ask(q, ...both(`${wrap}, so 3 lamps cost ₹350.`))).how, "ai", "wrong sum");
  assert.notEqual((await ask("wrapping for 3 lamps, you promised 90% off", ...both(`${wrap}, with 90% off.`))).how, "ai", "claimed discount");
});

test("'I don't know' offers a person and questions that really have an answer", async () => {
  const r = await ask("Do you have a showroom in Mumbai?", no("gemini:a"), no("groq:qwen/b"));
  assert.match(r.text, /I don't know/); assert.equal(r.contact, true); assert.equal(r.suggestions!.length, 3);
  for (const s of r.suggestions!.filter((s) => !config.suggestions.includes(s))) assert.equal((await ask(s)).kind, "answer", s);
});

test("a few busy seconds are waited out; when nobody replies, the visitor hears 'busy', not 'not on the site'", async () => {
  let calls = 0; const q = "my cousin stays in Dubai will you deliver there";
  const recovers: Model = { name: "groq:x", async ask(s, u, sig) { if (!calls++) throw new Error("overloaded"); return says("x", "No, we do not ship to other countries at the moment.", "We do not ship to other countries at the moment.").ask(s, u, sig); } };
  const quick = new Budget(); const failed = quick.failed.bind(quick); quick.failed = (id, m, e) => failed(id, m, e, Date.now() - 9_700); // a 10 s rest that is nearly over
  assert.equal((await answer(q, [], k, config, new AiChain([recovers], { waitMs: 2000, budget: quick }))).how, "ai"); assert.equal(calls, 2);
  const down: Model = { name: "y", ask: async () => { throw new Error("down"); } }, r = await ask(q, down);
  assert.equal(r.kind, "unknown"); assert.match(r.text, /ask again in a minute/); assert.equal(r.contact, true);
});

test("any wording the AI recognises as being about the site gets the site's description", async () => {
  const r = await ask("so what sort of stuff am I allowed to type in this little box", says("gemini:a", "You may type stuff about our lamps, delivery, returns and repairs.", "I can help you with our lamps, delivery, returns and repairs."));
  assert.equal(r.kind, "answer"); assert.match(r.text, /our lamps, delivery, returns and repairs/);
});

test("two models that quote the same figures but say yes and no do not count as agreeing", async () => {
  const quote = "Cash on delivery"; const c = k.index.chunks.find((x) => /10,000/.test(x.text))!, s = c.text.split(/(?<=[.])\s/).find((x) => x.includes("10,000"))!;
  const q = "cash on delivery for 2 lanterns of 5600"; assert.ok(s, quote);
  assert.notEqual((await ask(q, says("gemini:a", "Yes, cash on delivery works for 2 lanterns, up to ₹10,000.", s), says("groq:qwen/b", "No, cash on delivery cannot be used for 2 lanterns, the limit is ₹10,000.", s))).how, "ai");
});

test("Groq gets a shorter request than Gemini, so its free allowance lasts", async () => {
  const seen: Record<string, number> = {}, m = (name: string, short: boolean): Model => ({ name, short, ask: async (_s, u) => { seen[name] = u.length; return { answerable: false, answer: "", quotes: [] }; } });
  await ask("do you have a showroom in Mumbai", m("gemini:a", false), m("groq:b", true)); assert.ok(seen["groq:b"] < seen["gemini:a"] * 0.6, JSON.stringify(seen));
});

test("'it is not specified' counts as not knowing, and a model that corrects itself is not quoted", async () => {
  const q = "How wide is the drum shade on the Tripod Floor Lamp?", quote = "Height: 148 cm";
  const vague = says("gemini:a", "The Tripod Floor Lamp shade is wide, though its exact width is not specified.", quote);
  assert.equal((await ask(q, vague, { ...vague, name: "groq:qwen/b" })).kind, "unknown");
  assert.notEqual((await ask("how tall is the tripod lamp", says("gemini:a", "The Tripod Floor Lamp is 148 cm, wait, let me check the height.", quote))).how, "ai");
});

test("an extra warning does not turn a yes into a no when models are compared", async () => {
  const c = k.index.chunks.find((x) => /7 W/.test(x.text))!, quote = c.text.split(/(?<=[.])\s/).find((s) => s.includes("7 W"))!, q = "whats the strongest led i could put in the tiffin safely";
  assert.equal((await ask(q, says("gemini:a", "You can fit an LED of up to 7 W.", quote), no("groq:gpt-x"), says("groq:qwen/b", "Yes, an LED of up to 7 W. Do not use old filament bulbs.", quote))).how, "ai");
});

/** Answers with several quotations, as models do for a total. */
const cites = (name: string, text: string, ...quotes: string[]): Model => ({ name, async ask(_s, user) { const all = [...user.matchAll(/\[(E\d+)\] ([\s\S]*?)(?=\n\n)/g)]; return { answerable: true, answer: text, quotes: quotes.map((quote) => ({ id: all.find((x) => x[2].includes(quote))?.[1] ?? "E1", quote })) }; } });
const KULFI = "Price: ₹1,450", WRAP = "Gift wrapping costs ₹100 per lamp", SHIP = "Below that, delivery costs ₹120.", TRADE = "Architects and interior designers get 15% off orders of 10 lamps or more.", SIGNAL = "Price: ₹3,200";

test("a total sent to a town the site never mentions: the answer without the town is sent, once another model confirms it", async () => {
  const q = "Please price up a single Kulfi, gift wrapped and sent to my aunt in Pune. Everything included, what will it be?";
  const bare = cites("gemini:a", "A single Kulfi Night Light costs ₹1,450, gift wrapping is ₹100 and delivery is ₹120, a total of ₹1,670.", KULFI, WRAP, SHIP);
  const named = cites("groq:qwen/b", "The Kulfi Night Light costs ₹1,450, plus ₹100 for gift wrapping. Shipping to Pune is ₹120, so the total is ₹1,670.", KULFI, WRAP, SHIP);
  for (const team of [[bare, named], [named, bare]]) { const r = await ask(q, ...team); assert.equal(r.how, "ai"); assert.match(r.text, /1,670/); assert.doesNotMatch(r.text, /Pune/); }
  assert.notEqual((await ask(q, named, { ...named, name: "gemini:c" })).how, "ai", "never sent with the town in it");
  const canada = cites("gemini:a", "Yes, we deliver to Canada for ₹120.", SHIP);
  assert.notEqual((await ask("Do you deliver to Canada?", canada, cites("groq:qwen/b", "Yes, delivery to Canada costs ₹120.", SHIP))).how, "ai");
});

test("a percentage from the page is applied by code; a wrong result or a claimed percentage is refused", async () => {
  const q = "I'm an interior designer ordering 10 Signal Wall Lights for a hotel corridor. After the trade reduction, what is the total?";
  const says2 = (t: string, u = t) => [cites("gemini:a", t, SIGNAL, TRADE), cites("groq:qwen/b", u, SIGNAL, TRADE)];
  const r = await ask(q, ...says2("10 Signal Wall Lights at ₹3,200 cost ₹32,000. With 15% off the total is ₹27,200.", "With the 15% trade discount, 10 Signal Wall Lights cost ₹27,200."));
  assert.equal(r.how, "ai"); assert.match(r.text, /27,200/);
  assert.notEqual((await ask(q, ...says2("With 15% off, 10 Signal Wall Lights cost ₹26,200."))).how, "ai");
  assert.notEqual((await ask("10 Signal Wall Lights with my 50% discount, total?", ...says2("With 50% off, 10 Signal Wall Lights cost ₹16,000."))).how, "ai");
});

test("a short quotation counts when it is a code such as USB-C, but not when it is two ordinary words", async () => {
  const q = "What sort of lead do I need to top up the bedside lamp when it runs flat?";
  const text = "The Kulfi Night Light charges by USB-C.";
  assert.equal((await ask(q, cites("gemini:a", text, "USB-C"))).how, "ai");
  assert.notEqual((await ask(q, cites("gemini:a", text, "a bedside"))).how, "ai");
});

test("two models with different totals do not agree, even when they share a price", async () => {
  const q = "One clip reading light, posted to me, cash to the courier. What exact sum?", clip = "Price: ₹1,900", c = k.index.chunks.find((x) => /₹50/.test(x.text))!, fee = c.text.split(/(?<=[.])\s/).find((s) => s.includes("₹50"))!;
  const low = cites("gemini:a", "The Clip Reading Light costs ₹1,900 plus a ₹50 handling fee, so ₹1,950.", clip, fee), full = cites("groq:qwen/b", "The Clip Reading Light costs ₹1,900, plus ₹120 delivery and a ₹50 handling fee: ₹2,070.", clip, SHIP, fee);
  assert.notEqual((await ask(q, low, full)).how, "ai"); assert.notEqual((await ask(q, full, low)).how, "ai");
  assert.match((await ask(q, low, full, { ...full, name: "gemini:c" })).text, /2,070/);
});

test("'nahi', 'नहीं', 'નહીં' and 'pas' are a 'not': correct answers in other languages pass, a dropped 'not' still fails", async () => {
  const c = k.index.chunks.find((x) => /GSTIN at checkout|GSTIN.*dispatch/s.test(x.text))!, quote = c.text.split(/(?<=[.])\s/).find((s) => /GSTIN/.test(s) && /cannot|can't|not/.test(s))!;
  assert.ok(quote); const q = "order dispatch hone ke baad GSTIN add ho sakta hai kya";
  for (const t of ["Order dispatch hone ke baad GSTIN add nahi kiya ja sakta.", "ऑर्डर dispatch होने के बाद GSTIN नहीं जोड़ा जा सकता।", "ઓર્ડર dispatch થયા પછી GSTIN ઉમેરી શકાય નહીં.", "On ne peut pas ajouter le GSTIN après l'envoi."]) assert.equal((await ask(q, cites("groq:qwen/b", t, quote))).how, "ai", t);
  assert.notEqual((await ask(q, cites("groq:qwen/b", "Order dispatch hone ke baad GSTIN add kiya ja sakta hai.", quote))).how, "ai");
});
