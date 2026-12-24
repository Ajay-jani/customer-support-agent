// Content stored in the many shapes that real databases use.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SearchIndex } from "../src/search.ts";
import { columnsOf, fill, rowToDoc, toChunks } from "../src/documents.ts";
import { buildSynonyms, tokenize } from "../src/text.ts";

const text = (v: unknown) => fill("{v}", { v });
test("text from the common block editors is read as plain sentences", () => {
  const want = "Open Billing now.\nThen wait.";
  const cases: [string, unknown][] = [
    ["Sanity", [{ _type: "block", children: [{ _type: "span", text: "Open " }, { _type: "span", text: "Billing", marks: ["strong"] }, { _type: "span", text: " now." }] }, { _type: "image", asset: {} }, { _type: "block", children: [{ _type: "span", text: "Then wait." }] }]],
    ["Strapi", [{ type: "paragraph", children: [{ type: "text", text: "Open " }, { type: "link", url: "/b", children: [{ type: "text", text: "Billing" }] }, { type: "text", text: " now." }] }, { type: "paragraph", children: [{ type: "text", text: "Then wait." }] }]],
    ["Contentful", { nodeType: "document", data: {}, content: [{ nodeType: "paragraph", data: {}, content: [{ nodeType: "text", value: "Open ", marks: [], data: {} }, { nodeType: "text", value: "Billing now.", marks: [], data: {} }] }, { nodeType: "paragraph", data: {}, content: [{ nodeType: "text", value: "Then wait.", marks: [], data: {} }] }] }],
    ["Payload", { root: { type: "root", children: [{ type: "paragraph", children: [{ type: "text", text: "Open Billing now." }] }, { type: "paragraph", children: [{ type: "text", text: "Then wait." }] }] } }],
    ["Slate", [{ type: "p", children: [{ text: "Open " }, { text: "Billing", bold: true }, { text: " now." }] }, { type: "p", children: [{ text: "Then wait." }] }]],
    ["Editor.js", { time: 1, version: "2", blocks: [{ type: "paragraph", data: { text: "Open Billing now." } }, { type: "paragraph", data: { text: "Then wait." } }] }],
  ];
  for (const [name, v] of cases) { assert.equal(text(v), want, name); assert.equal(text(JSON.stringify(v)), want, `${name}, stored as text`); }
  assert.equal(text([{ heading: "Late?", text: "A £25 fee." }]), "Late?\nA £25 fee.");
});
test("lists, plain objects and ordinary text", () => {
  assert.equal(text(["Email", "Chat"]), "Email, Chat"); assert.equal(text(["Eat soft food.", "Do not smoke."]), "Eat soft food. Do not smoke.");
  assert.equal(text({ lunch: "12 to 3", last_order: "2:30" }), "lunch: 12 to 3\nlast order: 2:30");
  assert.equal(text("[Note] Bring a towel."), "[Note] Bring a towel."); assert.equal(text("{not json"), "{not json"); assert.equal(text([]), ""); assert.equal(text(0), "0");
});
test("values inside JSON columns, whether parsed or stored as text", () => {
  for (const info of [{ a: { b: "deep" } }, '{"a":{"b":"deep"}}']) assert.equal(fill("{info.a.b}", { info }), "deep");
  assert.equal(fill("x {info.gone.b}", { info: "{}" }), "");
});
test("prices in cents", () => {
  const m = { title: "{n}", url: "/{n}", body: ["${p.amount/100}"], price: "p.amount/100", currency: "$" };
  const doc = (amount: unknown) => rowToDoc({ n: "a", p: { amount } }, { ...m, body: ["Plan", ...m.body] }, "http://x")!;
  assert.equal(doc(1900).price, 19); assert.equal(doc(1900).sections[0].text, "Plan\n$19"); assert.equal(doc(4950).sections[0].text, "Plan\n$49.50"); assert.equal(doc("4950").price, 49.5);
  assert.equal(doc(null).price, null); assert.equal(doc(null).sections[0].text, "Plan"); assert.equal(doc("").price, null); assert.deepEqual(columnsOf(m), ["n", "p.amount"]);
});
test("everyday words in Hindi and Indian English", () => {
  assert.deepEqual(tokenize("पार्किंग है क्या?"), tokenize("पार्किंग")); assert.ok(buildSynonyms().get(tokenize("timings")[0])?.has(tokenize("opening")[0]));
});

test("a question used as a heading is an exact question, unless pages answer it differently", () => {
  const page = (title: string, ...faqs: [string, string][]) => ({ title, url: `http://x/${title}`, kind: "page", sections: faqs.map(([heading, text]) => ({ heading, text })) });
  const index = new SearchIndex(toChunks([page("Shops", ["How long does it take?", "4 weeks."], ["Who owns the code?", "You do."]), page("Apps", ["How long does it take?", "9 weeks."], ["Who owns the code?", "You do."]), page("Games", ["How long does it take?", "1 year."])]));
  assert.equal(index.questions.get("who owns the code")?.text, "Who owns the code?"); assert.equal(index.questions.has("how long does it take"), false);
});
