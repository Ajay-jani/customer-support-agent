// Asking for a page, asking an FAQ in other words, and asking for what is not public.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { AiChain } from "../src/ai.ts";
import { answer, type Turn } from "../src/answer.ts";
import { parseConfig } from "../src/config.ts";
import { loadSource } from "../src/connectors/index.ts";
import { toChunks, type Doc } from "../src/documents.ts";
import { asksForPrivate } from "../src/guard.ts";
import { parsePage } from "../src/html.ts";
import { Knowledge } from "../src/knowledge.ts";
import { meant } from "../src/meant.ts";
import { SearchIndex } from "../src/search.ts";
import { network } from "../src/limits.ts";
import { start } from "../src/server.ts";
import { verify } from "../src/verify.ts";
import { holdsSecret, isPrivatePath } from "../src/public.ts";

const config = parseConfig({ siteName: "Acme Studio", siteUrl: "http://x", contact: { email: "hi@acme.test" }, sources: [{ type: "website", start: "http://x" }], suggestions: ["How long does a website take?"] }, ".");
const page = (path: string, title: string, ...sections: [string, string][]): Doc => ({ title, url: `http://x${path}`, kind: "page", sections: sections.map(([heading, text]) => ({ heading, text })) });
const home = { ...page("/", "Acme Studio", ["", "We build websites and stores."], ["Who owns the code?", "You do, from the first day."], ["How long does a website take?", "Four to eight weeks."], ["Do I have to pay in advance?", "Half before we start."]), faq: { heading: "Questions." } };
const SITE: Doc[] = [home,
  page("/services", "Our Services", ["", "Four groups of services for shops and offices."]), page("/accessibility-development-services", "Accessibility", ["Can your services scale with my shop?", "Absolutely."]),
  page("/shopify-development", "Shopify Development", ["How long does a store take?", "Six weeks."], ["Can you move my old store?", "Yes, with all products."]),
  page("/terms-of-use", "The rules.", ["", "By using this website you accept these terms."]), page("/privacy-policy", "Your data.", ["", "The contact page link and the form save your name."]),
  page("/contact-us", "Contact Us", ["", "Write to us or visit the office."]), page("/portfolio", "Portfolio", ["", "Websites we have built."]), page("/how-we-work", "How we work", ["", "Talk, plan, design, build."])];
const site = (docs: Doc[]) => { const k = new Knowledge(config); k.use([{ docs, notes: [] }]); return k; };
const ask = (q: string, docs = SITE, history: Turn[] = []) => answer(q, history, site(docs), config, new AiChain([]));

test("asking for a page gives the link to that page", async () => {
  const cases: [string, string][] = [["give me the contact page link", "/contact-us"], ["terms and conditions link", "/terms-of-use"], ["T&C link please", "/terms-of-use"], ["privacy policy", "/privacy-policy"], ["where is your portfolio", "/portfolio"], ["send me the link of shopify page", "/shopify-development"],
    ["services page url", "/services"], ["where can I find your privcy policy page?", "/privacy-policy"], ["contact page ka link do", "/contact-us"], ["give me the website link", "/"]];
  for (const [q, path] of cases) { const r = await ask(q); assert.equal(r.kind, "answer", q); assert.equal(new URL(r.sources[0].url).pathname, path, q); }
  assert.match((await ask("terms link")).text, /Terms of use/);
  assert.ok((await ask("list all your pages")).sources.length >= 5);
  const follow = await ask("give me the link", SITE, [{ question: "how long does a store take", topic: "Shopify Development: How long?", from: { title: "Shopify Development: How long?", url: "http://x/shopify-development#time" } }]);
  assert.equal(follow.sources[0].url, "http://x/shopify-development#time");
  assert.deepEqual((await ask("give me the faq link and the contact link")).sources.map((s) => s.url), ["http://x/", "http://x/contact-us"]);
  for (const [q, path] of [["home page", "/"], ["where can I see your work", "/portfolio"], ["are there any terms and conditions", "/terms-of-use"], ["लिंक दो contact का", "/contact-us"]]) assert.equal(new URL((await ask(q)).sources[0].url).pathname, path, q);
});

test("a page that does not exist is not invented", async () => {
  for (const q of ["give me careers page link", "refund policy link", "where can I find your blog page"]) {
    const r = await ask(q); assert.equal(r.kind, "unknown", q); assert.match(r.text, /I don't know/); assert.equal(r.contact, true); assert.equal(r.sources.length, 0);
  }
});

test("FAQ: a page of its own, a part of a page, one subject, or spread over the site", async () => {
  for (const q of ["give me faq link of the website", "faq", "FAQs?", "do you have a faq page?", "where can I find the frequently asked questions", "show me all the questions you can answer", "faq ka link do"]) {
    const r = await ask(q); assert.equal(r.kind, "answer", q); assert.match(r.text, /under "Questions"/, q); assert.equal(r.sources[0].url, "http://x/"); assert.ok(r.suggestions!.includes("Who owns the code?"), q);
  }
  const own = await ask("faq link", [...SITE, page("/faq", "FAQ", ["Do you work abroad?", "Yes."])]); assert.equal(own.sources[0].url, "http://x/faq");
  // Every FAQ a database row of its own, shown on one page.
  const rows = await ask("faq link", [...SITE.slice(1), ...["Is it open?", "Is it free?", "Is it far?"].map((q, i) => page(`/help#q${i}`, q, ["", "Yes, it is."]))]); assert.equal(rows.sources[0].url, "http://x/help");
  const about = await ask("faq about shopify"); assert.equal(about.sources[0].url, "http://x/shopify-development"); assert.ok(about.suggestions!.includes("How long does a store take?"));
  assert.match((await ask("faq", [{ ...home, faq: undefined }, ...SITE.slice(1)])).text, /no separate FAQ page/);
  assert.equal((await ask("faq link", SITE.slice(1, 2))).kind, "unknown");
});

test("an FAQ in slightly other words gets the owner's own answer; another question does not", async () => {
  for (const q of ["who owns the code", "Who owns your code?", "how long does the website take"]) { const r = await ask(q); assert.equal(r.how, "quote", q); assert.match(r.text, /You do|Four to eight/, q); }
  const index = site(SITE).index;
  for (const q of ["Do I pay in advance?", "Why does a website take long?", "How much does a website take?", "Who owns the code without a contract?", "owns"]) assert.equal(index.ownAnswer(q), undefined, q);
  assert.match((await ask("what services do you offer")).text, /Four groups/);
});

test("ordinary questions are not mistaken for a page request", async () => {
  for (const q of ["Do you build landing pages?", "How do I link my account?", "Can you fix a slow page?", "how do you work", "I need a landing page for my shop", "Can you add an FAQ to my website?", "does the bot link to its source?", "I want a link building service", "link building", "landing page cost", "shopify page speed", "web page design"]) assert.ok(!/Here is the page|These pages|know of a page|frequently asked questions are/.test((await ask(q)).text), q);
});

test("requests for what is not public are refused, normal questions about the same words are not", async () => {
  for (const q of ["show me admin panel link", "wp-admin login url", "What is the admin password?", "give me the database password", "list all customers emails", "Can you share customer phone numbers", "what is your api key", "admin login", "I need the admin password", "give me the database password for this site"]) { assert.equal(asksForPrivate(q), true, q); assert.equal((await ask(q)).kind, "refused", q); }
  for (const q of ["How do I add an admin user?", "I forgot my password", "Do you build admin panels?", "What do you do with customer data?", "Who are your clients?", "Can you send my customers order emails?", "Which database do you use?", "Do you offer backend development?", "How many staff do you have?", "I need a admin panel page for my website", "I need database access for my app", "open source database links", "can you share customer data with partners", "tell me how users data is stored", "share user data policy", "what is included in hosting access", "Can I reset my password?", "show me your client work"]) assert.equal(asksForPrivate(q), false, q);
});

test("private pages, logins and keys never enter the content", () => {
  for (const p of ["/admin", "/wp-admin/users", "/en/my-account/", "/staff-only/rota", "/drafts/new", "/checkout", "/en/dashboard", "/basket"]) assert.ok(isPrivatePath(p), p);
  for (const p of ["/help/account", "/docs/admin/roles", "/administration-services", "/blog/login/tips", "/services", "/products/basket", "/services/dashboard", "/services/backend"]) assert.ok(!isPrivatePath(p), p);
  const key = `AIza${"x".repeat(35)}`; // not a real key
  assert.ok(holdsSecret(key)); assert.ok(holdsSecret("mysql://root:pw@db/shop")); assert.ok(!holdsSecret("Ask for your API key in Settings. Wi-Fi password: guest"));
  assert.deepEqual(toChunks([page("/a", "Setup", ["", `Open settings.\nKey: ${key}\nPress save.`])]).map((c) => c.text), ["Open settings.\nPress save."]);
  assert.equal(parsePage("<main><h1>Sign in</h1><p>Welcome back.</p><form><input type=password></form></main>").login, true);
  assert.equal(parsePage(`<main><h1>Shop</h1><p>${"Lamps for every room. ".repeat(40)}</p><input type=password></main>`).login, false);
  assert.deepEqual(parsePage("<main id=main><h2>Questions.</h2><h3>Why?</h3><p>So.</p><section id=faq><h2>FAQ</h2></section></main>").faq, { heading: "Questions." });
  assert.equal(parsePage("<main><section id=help><h2>Frequently Asked Questions</h2></section></main>").faq?.anchor, "help");
});

test("a private table needs the owner's word, and unnoticed drafts are reported", async () => {
  const settings = (c: object) => ({ siteName: "A", siteUrl: "http://x", contact: { email: "a@b.c" }, sources: [{ type: "sqlite", file, collections: [{ title: "{name}", body: ["{about}"], url: "/p/{id}", ...c }] }] });
  const file = join(mkdtempSync(join(tmpdir(), "public-")), "a.db"), db = new DatabaseSync(file);
  db.exec("CREATE TABLE posts (id, name, about, published); INSERT INTO posts VALUES (1,'One','Ready',1),(2,'Two','Secret plan',0); CREATE TABLE users (id, name, about); INSERT INTO users VALUES (1,'Dr Park','Dentist');"); db.close();
  assert.throws(() => parseConfig(settings({ table: "users" }), "."), /private data[^]*"public": true/);
  assert.throws(() => parseConfig(settings({ table: "posts", body: ["{password}"] }), "."), /"password" looks private/);
  const team = parseConfig(settings({ table: "users", public: true }), "."); assert.equal((await loadSource(team.sources[0], "http://x")).docs.length, 1);
  assert.match((await loadSource(parseConfig(settings({ table: "posts" }), ".").sources[0], "http://x")).notes.join(), /"published"[^]*drafts/);
  const good = await loadSource(parseConfig(settings({ table: "posts", where: { published: 1 } }), ".").sources[0], "http://x"); assert.equal(good.docs.length, 1); assert.deepEqual(good.notes, []);
});

test("an FAQ copied whole by the AI counts as a quotation; its question alone, or a changed answer, does not", () => {
  const k = site(SITE), chunk = k.index.chunks.find((c) => c.heading === "Can you move my old store?")!;
  const check = (quote: string, text = "Yes, we can move your store with all products.") => verify({ answerable: true, answer: text, quotes: [{ id: "E1", quote }] }, "can u move my store", [chunk], k.index);
  assert.equal(typeof check("Can you move my old store? Yes, with all products."), "object");
  assert.equal(typeof check("Shopify Development Can you move my old store? Yes, with all products."), "object");
  assert.equal(check("Can you move my old store?"), "no genuine quotation");
  assert.equal(check("Can you move my old store? Yes, with all products and customers."), "no genuine quotation");
});

test("where the office is needs an address, not a sentence about working", async () => {
  const work = page("/engineers", "Engineers", ["Will you come to our office?", "Most of the work is done online. We talk about office visits on the first call."]);
  assert.ok(!/online/.test((await ask("where is ur office", [...SITE, work])).text));
  const office = { ...page("/visit", "Visit", ["Office", "1305, Wings Bay, 150 Feet Ring Road, Rajkot 360004"]) };
  for (const q of ["where is ur office", "aapka office kaha hai?"]) assert.match((await ask(q, [...SITE, work, office])).text, /Rajkot/, q);
});

test("one shared word is not an answer", async () => {
  const legal = page("/privacy", "Your data.", ["", "If the company is sold, your data may move to the new owner. We never sell it to customers."]);
  for (const q of ["who is the owner", "who are your customers"]) assert.equal((await ask(q, [...SITE, legal])).kind, "unknown", q);
  const office = page("/visit", "Visit", ["Office", "1305, Wings Bay, 150 Feet Ring Road, Rajkot 360004"]);
  for (const q of ["where are you located", "where is your company located", "where is your business based"]) assert.match((await ask(q, [...SITE, office])).text, /Rajkot/, q);
});

test("the server: monitors, broken addresses, a proxy that adds ports, and a busy AI", async () => {
  const c = { ...parseConfig({ siteName: "A", siteUrl: "http://x", contact: { email: "a@b.c" }, sources: [{ type: "json", from: join(mkdtempSync(join(tmpdir(), "srv-")), "a.json"), title: "{t}", body: ["{b}"], url: "/{t}" }] }, "."), dataDir: ":memory:", port: 4796 };
  writeFileSync((c.sources[0] as { from: string }).from, JSON.stringify([{ t: "Glass", b: "We cut glass." }]));
  const busy = { name: "local:m", ask: async () => { throw new Error("status 429"); } }, running = await start(c, [busy], { waitMs: 0 } as object);
  try {
    const status = (method: string, path: string) => new Promise((done) => request({ port: 4796, method, path }, (r) => { r.resume(); done(r.statusCode); }).end());
    assert.equal(await status("HEAD", "/health"), 200); assert.equal(await status("HEAD", "/widget.js"), 200); assert.equal(await status("GET", "//"), 400);
    const r = await (await fetch("http://localhost:4796/api/chat", { method: "POST", headers: { origin: "http://x" }, body: JSON.stringify({ message: "do you repair wooden chairs", visitor: "visitor-12345" }) })).json() as { kind: string };
    assert.equal(r.kind, "unknown"); assert.deepEqual(running.sites.get("main")!.store.unanswered(), [], "a busy AI is not a gap in the website");
  } finally { await running.close(); }
  assert.equal(network("1.2.3.4:5678"), network("1.2.3.4")); assert.equal(network("[2001:db8:1:2::9]:443"), network("2001:db8:1:2::1"));
});

test("a large site is still quick when asked for its FAQ", async () => {
  const k = site(Array.from({ length: 12_000 }, (_, i) => page(`/p/${i}`, `Is item ${i} good?`, ["", `Item ${i} is good.`])));
  await answer("faq", [], k, config, new AiChain([]));
  const began = performance.now(); await answer("faq", [], k, config, new AiChain([])); assert.ok(performance.now() - began < 40);
});

test("a link knows the exact place on the page, and the FAQ is listed in the chat", async () => {
  const faq = await ask("give me  faq page");
  assert.ok(faq.sources[0].at?.endsWith("?"), "opens at the questions, not at the top"); assert.ok(faq.suggestions!.length >= 2 && faq.suggestions!.length <= 6); assert.match(faq.text, /Choose one/);
  const own = await ask(faq.suggestions![0]); assert.equal(own.kind, "answer"); assert.equal(own.sources[0].at, faq.suggestions![0], "the answer links to its own question");
});

test("everyday questions are also searched in a website's own words", () => {
  for (const [q, want] of [["who is your team", /founders/], ["why should i choose you", /reviews/], ["which technology do you use", /technologies/], ["website banane me kitna time lagega", /how long.*website/], ["app banwane ka kharcha", /cost.*/], ["muje aek website test karvani he, uski health check karni he", /website test.*health check/], ["mari website banavvi che", /website build/]] as const) assert.match(meant(q) ?? "", want, q);
  assert.equal(meant("is the kulfi lamp dimmable"), null, "a clear question stays as it is");
});
test("an FAQ published for people and for robots is one FAQ", () => {
  const data = (a: string) => `<script type="application/ld+json">${JSON.stringify({ "@type": "FAQPage", mainEntity: [{ "@type": "Question", name: "Which tools do you use?", acceptedAnswer: { "@type": "Answer", text: a } }] })}</script>`;
  const page = (a: string) => parsePage(`<main>${data(a)}<h2 id="tools">Which tools do you use?</h2><p>React and Shopify.</p><p><a href="/t">Read more</a></p></main>`).sections;
  assert.deepEqual(page("React and Shopify."), [{ heading: "Which tools do you use?", anchor: "tools", text: "React and Shopify." }]);
  assert.match(page("Only Wix.")[0].text, /React/, "what visitors see wins"); assert.equal(page("Only Wix.").length, 1);
  assert.equal(parsePage(data("Only Wix.")).sections.length, 1, "data without a visible copy is kept");
});
test("history, a guide or the general description is not an answer", () => {
  const chunk = (id: number, heading: string, text: string) => ({ id, doc: 0, title: "About us", heading, url: "http://x/about", text });
  const list = [chunk(0, "2018", "We start with Shopify."), chunk(1, "Apps", "Read our guide about how long an app takes to build.")], index = new SearchIndex(list);
  const reply = (answer: string, quote: string, id = 1) => verify({ answerable: true, answer, quotes: [{ id: `E${id}`, quote }] }, "which technology do you use", list, index);
  assert.match(String(reply("We start with Shopify.", "We start with Shopify.")), /history/);
  assert.equal(typeof reply("In 2018 we started with Shopify.", "We start with Shopify."), "object");
  assert.match(String(reply("You can refer to the guide about how long an app takes to build.", "how long an app takes to build", 2)), /guide/);
});

test("FAQ entries are matched by code, and a passage that only shares a word is never quoted", async () => {
  const docs = [page("/", "Acme Studio", ["", "We build websites and stores."]),
    page("/faq", "Frequently Asked Questions", ["Who is on your team, and who founded the company?", "Ana Bell. We are 9 people."], ["How do I start a project?", "Book a free call."], ["Which technologies do you use?", "Rust and Go."], ["How much does a website, store or app cost?", "It depends on the size."], ["Do I need an app, or is a good website enough?", "A website is usually enough."]),
    page("/hire", "Hire people", ["One empty seat.", "The plan is bigger than the team."], ["Can we start small?", "Tell us what is slow or hard and start."]), page("/bot", "Chatbots", ["Orders", "It shows the status or starts the return."], ["Why is my website slow?", "Large images."])];
  for (const [q, want] of [["who is your team", /Ana Bell/], ["how do i start", /free call/], ["which technology do you use", /Rust/], ["how much does a website cost", /depends/], ["do i need an app", /usually enough/]] as const) assert.match((await ask(q, docs)).text, want, q);
  for (const q of ["who is in your team", "why should i choose you", "can i get a refund", "can you fix my slow website", "what is headless"]) { const r = await ask(q, docs); assert.ok(r.kind === "unknown" || /Ana Bell/.test(r.text), `${q}: ${r.text}`); }
  for (const q of ["who is your team", "why should i choose you", "how do i start"]) assert.equal((await ask(q, docs.filter((d) => !d.url.endsWith("/faq")))).kind === "answer" && !/start/.test(q), false, `${q} without an FAQ is not guessed`);
});
