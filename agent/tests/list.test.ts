// "Which ones do you have?" on made-up businesses: the list always comes from the site as it is, never from the agent's code.
import assert from "node:assert/strict";
import { test } from "node:test";
import { AiChain, type Model } from "../src/ai.ts";
import { answer } from "../src/answer.ts";
import { parseConfig } from "../src/config.ts";
import type { Doc } from "../src/documents.ts";
import { Knowledge } from "../src/knowledge.ts";
import { listFor, quotedItems } from "../src/list.ts";
import { plain } from "../src/text.ts";

const page = (path: string, title: string, parts: [string, string][]): Doc => ({ title, url: `https://riverside.example${path}`, kind: "page", price: null, sections: parts.map(([heading, text]) => ({ heading, text })) }) as unknown as Doc;
const NAMES = ["Pottery for beginners", "Glass painting", "Wood carving", "Bookbinding", "Weaving", "Silver rings"];
const workshops = (names: string[]) => page("/workshops", "Free workshops this winter", names.map((n) => [n, `Two hours with a teacher.\nBring an apron.`]));
const filler = Array.from({ length: 30 }, (_, i) => page(`/news/${i}`, `Story ${i}`, [["Free time in the valley", `Our free magazine wrote about story ${i}. ${"The river was high and the bridge was closed for a while. ".repeat(25)}`]]));
const names = (q: string, docs: Doc[]) => (listFor(q, docs)?.text ?? "").split("\n").map((l) => l.split(":")[0]);

test("a list question gets the whole list, and a changed page changes it", () => {
  for (const q of ["which workshops do you offer for free", "What workshops do you have?", "kaun se workshops free hai"]) assert.deepEqual(names(q, [...filler, workshops(NAMES)]), NAMES, q);
  assert.deepEqual(names("which workshops do you have", [...filler, workshops(["Candle making", ...NAMES.slice(3)])]), ["Candle making", ...NAMES.slice(3)]);
  assert.equal(listFor("which workshops do you have", filler), null, "the site has none: no list");
  assert.equal(listFor("How long does a workshop take?", [workshops(NAMES)]), null, "not a question for a list");
});

test("without a page for it, the pages or records of that kind are the list", () => {
  const each = NAMES.map((n, i) => page(`/courses/${i}`, n, [["", `About ${n}.`]]));
  assert.deepEqual(names("which courses do you have", [...filler, ...each]), NAMES);
  const rows = NAMES.map((n) => ({ ...page(`/p/${n}`, n, [["", "Made here."]]), kind: "kettle" })) as Doc[];
  assert.deepEqual(names("what kettles do you sell", rows), NAMES);
  assert.equal(listFor("which courses do you have", each)!.url, "https://riverside.example/", "one course is not the list of courses");
  assert.equal(names("which courses do you have", Array.from({ length: 90 }, (_, i) => page(`/courses/${i}`, `Course ${i}`, [["", "x"]]))).at(-1), "There are more on the website.");
});

const config = parseConfig({ siteName: "Riverside", siteUrl: "https://riverside.example", about: "workshops", contact: { email: "hello@riverside.example" }, sources: [{ type: "website", start: "https://riverside.example/" }] }, ".", { secrets: false });
const knowing = (docs: Doc[]) => { const k = new Knowledge(config); k.use([{ docs, notes: [] } as any]); return k; };

test("a quotation of a list may name items one after another, but nothing that is not in it", () => {
  const list = listFor("which workshops do you have", [workshops(NAMES)])!, words = (s: string) => quotedItems(list.text, plain(s));
  assert.equal(words("Pottery for beginners, Weaving and Silver rings")?.length, 3);
  assert.equal(words("Weaving: Two hours with a teacher. Bookbinding: Two hours with a teacher.")?.length, 2);
  assert.equal(words("Weaving, Skydiving"), null);
  assert.equal(words("Skydiving"), null);
});

test("the AI is given every item, and its complete answer links to the page", async () => {
  let given = "";
  const ai: Model = { name: "gemini:one", ask: async (_s, user) => { given = user; return { answerable: true, answer: `Our free workshops are ${NAMES.join(", ")}.`, quotes: [{ id: "E1", quote: NAMES.join(", ") }] }; } };
  const r = await answer("which workshops do you offer for free", [], knowing([...filler, workshops(NAMES)]), config, new AiChain([ai]));
  for (const n of NAMES) assert.ok(given.includes(n) && r.text.includes(n), n);
  assert.equal(r.sources[0].url, "https://riverside.example/workshops");
});

test("\"I couldn't find that\" needs two models; when the second one is down, the visitor hears that", async () => {
  const no: Model = { name: "gemini:one", ask: async () => ({ answerable: false }) }, down: Model = { name: "groq:two", ask: async () => { throw new Error("down"); } }, too: Model = { ...no, name: "groq:three" };
  const run = (...m: Model[]) => answer("which workshops teach sailing on the river", [], knowing([...filler, workshops(NAMES)]), config, new AiChain(m, { budgetMs: 1500 }));
  const alone = await run(no, down); assert.match(alone.text, /couldn't double-check/); assert.equal(alone.busy, true); assert.equal(alone.contact !== false, true);
  assert.match((await run(no, too)).text, /I couldn't find that/);
  assert.match((await run(no)).text, /I couldn't find that/, "with one model only there is nobody to ask");
});
