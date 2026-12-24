// "Paste your address": what the setup works out, and that nobody can misuse it.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { after, before, test } from "node:test";
import { loadWebsite } from "../src/connectors/website.ts";
import { asksForContact } from "../src/guard.ts";
import { discover, nameFromTitle, siteId, toAddress } from "../src/discover.ts";
import { start, type Running } from "../src/server.ts";

const PORT = 55500, SITE = `http://localhost:${PORT}`, AGENT = 55501, agent = `http://localhost:${AGENT}`, PASSWORD = "a long test password";
const product = (name: string, price: string | null) => `<title>${name} | Pot & Kettle</title><main><h1>${name}</h1><p>A sturdy ${name.toLowerCase()} made by hand in our own workshop.</p></main>${price ? `<script type="application/ld+json">{"@type":"Product","name":"${name}","offers":{"price":"${price}","priceCurrency":"EUR"}}</script>` : ""}`;
const pages: Record<string, string> = {
  "/": `<title>Welcome | Pot &amp; Kettle</title><meta property="og:site_name" content="Pot &amp; Kettle"><link rel="stylesheet" href="/s.css"><main><h1>Pots that last</h1><p>We make pots and kettles in a small workshop by the river.</p></main><a href="/contact">Contact</a><a href="/help">Help</a>`,
  "/contact": `<title>Contact</title><main><h1>Contact</h1><p>Write to hello@potkettle.example and we reply within a day.</p><a href="tel:+44%2020%207946%200000">Call</a><a href="https://wa.me/442079460001">Chat</a></main>`,
  "/help": `<title>Help</title><main><h1>Help</h1><h2>How long does delivery take?</h2><p>Delivery takes 4 working days.</p><h2>Can I return a pot?</h2><p>Yes, returns are free for 60 days.</p></main>`,
  "/pots/stew": product("Stew pot", "45"), "/pots/soup": product("Soup pot", "30"),
};
let shop: Server, running: Running, dir: string, extra: Record<string, string> = {};
before(async () => {
  shop = createServer((req, res) => {
    const path = req.url!.split("?")[0], body = { ...pages, ...extra }[path];
    if (path === "/robots.txt") return void res.end(`User-agent: *\nDisallow: /secret\nSitemap: ${SITE}/map/index.xml`);
    if (path === "/map/index.xml") return void res.end(`<loc>${SITE}/map/products.xml?from=1&amp;to=9</loc>`);
    if (path === "/map/products.xml") return void res.end(`<loc>${SITE}/pots/stew</loc><loc>${SITE}/pots/soup</loc>`);
    if (path === "/s.css") return void res.end(":root{--wp--preset--color--red:#ff0000;--grey:#777}.btn-buy{background:#b4431f}a{color:#0000ee}p{color:#0000ee}");
    if (body === undefined) return void res.writeHead(404).end();
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
  }).listen(PORT);
  dir = mkdtempSync(join(tmpdir(), "agent-sites-"));
  process.env.SETUP_PASSWORD = PASSWORD;
  running = await start(null, [], { sitesDir: dir, port: AGENT });
});
after(async () => { await running.close(); shop.close(); shop.closeAllConnections(); });

const api = async (method: string, path: string, body?: unknown, password = PASSWORD) => {
  const r = await fetch(`${agent}/api/setup/${path}`, { method, headers: { authorization: `Bearer ${password}`, connection: "close", "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, headers: r.headers, data: r.headers.get("content-type") === "application/zip" ? Buffer.from(await r.arrayBuffer()) : await r.json() as any };
};
const add = async (address: string) => {
  const first = await api("POST", "sites", { address });
  if (!first.data.job) return first.data;
  for (;;) { const { data } = await api("GET", `jobs/${first.data.job}`); if (data.done) return data; await new Promise((r) => setTimeout(r, 30)); }
};
const ask = async (message: string, origin?: string, site?: string) => {
  const r = await fetch(`${agent}/api/chat${site ? `?site=${site}` : ""}`, { method: "POST", headers: { connection: "close", "content-type": "application/json", ...(origin && { origin }) }, body: JSON.stringify({ message, visitor: `visitor-${Math.random().toString(36).slice(2)}` }) });
  return { status: r.status, ...(await r.json() as any) };
};

test("the address may be typed the way people type it", () => {
  assert.equal(toAddress(" www.MyShop.com "), "https://www.myshop.com/"); assert.equal(toAddress("localhost:3000"), "http://localhost:3000/"); assert.equal(toAddress("http://a.b/x"), "http://a.b/x");
  for (const bad of ["", "my shop", "shop", "ftp://a.b", "file:///etc/passwd", "javascript:alert(1)", "https://user:pw@a.b"]) assert.throws(() => toAddress(bad), /website address/, bad);
  assert.equal(siteId("https://www.My-Shop.co.uk/x"), "my-shop-co-uk"); assert.equal(siteId("http://localhost:3000"), "localhost-3000");
  assert.equal(nameFromTitle("Home | Saltmarsh House", "https://x.example"), "Saltmarsh House"); assert.equal(nameFromTitle("Handmade lamps for homes - Lampwright", "https://lampwright.com"), "Lampwright"); assert.equal(nameFromTitle("", "https://www.a.com"), "a.com");
});

test("every setting is worked out from the website", async () => {
  const { raw, loaded } = await discover(`localhost:${PORT}`);
  assert.equal(raw.siteName, "Pot & Kettle"); assert.deepEqual(raw.contact, { email: "hello@potkettle.example", phone: "+44 20 7946 0000", whatsapp: "+442079460001", url: `${SITE}/contact` });
  assert.equal(raw.accent, "#b4431f"); assert.equal(raw.about, "our products, delivery and returns"); assert.equal(raw.sources[0].kind, "product pots");
  assert.ok(raw.suggestions.includes("How long does delivery take?")); assert.equal(loaded.docs.filter((d) => d.price).length, 2, "products listed only in a Shopify-style sitemap");
});

test("one product without price data stops price comparisons", async () => {
  extra = { "/pots/tea": product("Tea pot", null).replace("A sturdy", "Only €25. A sturdy"), "/": `${pages["/"]}<a href="/pots/tea">Tea</a>` };
  const { loaded } = await discover(SITE);
  assert.equal(loaded.incomplete, true, "a visible price that is not published as data");
  extra["/pots/tea"] = product("Tea pot", null); const quiet = (await discover(SITE)).loaded; extra = {};
  assert.equal(quiet.incomplete, false); assert.equal(quiet.docs.find((d) => d.title === "Tea pot")!.price, null, "price on request");
});

test("a line that stands on every page is kept once", async () => {
  const line = "Sign up for our letter and get ten percent off your next order.";
  extra = Object.fromEntries(Object.entries(pages).map(([p, h]) => [p, h.replace("</main>", `<p>${line}</p></main>`)]));
  const { docs } = await loadWebsite({ type: "website", start: SITE }); extra = {};
  assert.equal(docs.flatMap((d) => d.sections).filter((s) => s.text.includes(line)).length, 1); assert.equal(docs.length, 5);
});

test("add, answer, edit, restart, remove", async () => {
  const { site } = await add(SITE); assert.equal(site, `localhost-${PORT}`);
  assert.match((await ask("How long does delivery take?", SITE)).text, /4 working days/); assert.match((await ask("What is your cheapest pot?", SITE)).text, /Soup pot/);
  const call = await ask("What is your WhatsApp number?", SITE); assert.match(call.text, /442079460001/); assert.equal(call.kind, "answer");
  const seen = (await api("GET", `sites/${site}`)).data; assert.equal(seen.pages, 5); assert.equal(seen.priced, 2); assert.deepEqual(seen.notes, []);
  const form = { siteName: "Pots", about: "pots", accent: "#123456", email: "a@b.co", phone: "", contactPage: "", suggestions: ["Hi?", "", " "] };
  assert.deepEqual((await api("PUT", `sites/${site}`, form)).data.contact, { email: "a@b.co" });
  assert.equal((await api("PUT", `sites/${site}`, { ...form, email: "nope" })).status, 400); assert.equal((await api("PUT", `sites/${site}`, { ...form, siteName: " " })).status, 400);
  assert.equal((await add(`localhost:${PORT}`)).site, site); assert.equal((await api("GET", `sites/${site}`)).data.siteName, "Pots", "adding it again keeps the changes");
  await ask("Do you sell bicycles?", SITE); assert.deepEqual((await api("GET", `sites/${site}`)).data.unanswered, ["Do you sell bicycles?"]);

  await running.close(); shop.closeAllConnections(); await new Promise((r) => shop.close(r));
  running = await start(null, [], { sitesDir: dir, port: AGENT });
  assert.match((await ask("How long does delivery take?", SITE)).text, /4 working days/, "works at once after a restart, even while the website is down");
  await new Promise<void>((r) => shop.listen(PORT, () => r()));
  assert.equal((await api("POST", `sites/${site}/installed`, { agent })).data.installed, false); extra = { "/": `${pages["/"]}<script src="${agent}/widget.js" defer></script>` };
  assert.equal((await api("POST", `sites/${site}/installed`, { agent })).data.installed, true); extra = {};
  assert.equal((await api("DELETE", `sites/${site}`)).status, 200); assert.equal((await ask("Hi", SITE)).status, 403); assert.deepEqual((await api("GET", "sites")).data.sites, []);
});

test("mistakes are explained in plain words", async () => {
  assert.match((await add("localhost:1")).error, /could not be opened/); assert.match((await api("POST", "sites", { address: "hello there" })).data.error, /www\.myshop\.com/);
  extra = { "/": "<title>App</title><div id=root></div>" }; assert.match((await add(SITE)).error, /no page could be read|almost no text/); extra = {};
  assert.match((await add(`${SITE}/nothing-here`)).error, /code 404/);
});

test("only the owner can use the setup, and websites cannot reach each other", async () => {
  await add(SITE);
  for (const [m, p] of [["GET", "sites"], ["POST", "sites"], ["DELETE", `sites/localhost-${PORT}`], ["POST", "wordpress"]] as const) assert.equal((await api(m, p, m === "GET" ? undefined : {}, "wrong")).status, 401);
  for (const path of ["sites/..%2f..%2fetc", "sites/../../.env", "sites/main", "sites/__proto__"]) assert.equal((await fetch(`${agent}/api/setup/${path}`, { headers: { authorization: `Bearer ${PASSWORD}` } })).status, 404, path);
  assert.equal((await ask("Hi", "https://evil.example")).status, 403); assert.equal((await ask("Hi", "https://evil.example", `localhost-${PORT}`)).status, 403, "naming the site does not help"); assert.equal((await ask("Hi", agent, `localhost-${PORT}`)).status, 200, "the preview works");
  const r = await fetch(`${agent}/api/setup/sites`, { headers: { authorization: `Bearer ${PASSWORD}`, origin: "https://evil.example" } }); assert.equal(r.headers.get("access-control-allow-origin"), null);
  const page = await fetch(`${agent}/setup`); assert.match(page.headers.get("content-security-policy")!, /frame-ancestors 'none'/); assert.doesNotMatch(await page.text(), new RegExp(PASSWORD));
  // Guessing is stopped for that address, even for the right password; the owner, somewhere else, still gets in.
  const from = (password: string, address: string) => running.setup!.handle("GET", "sites", password, null, address);
  for (let i = 0; i < 20; i++) assert.equal((await from("wrong", "203.0.113.9")).status, 401);
  assert.equal((await from(PASSWORD, "203.0.113.9")).status, 429); assert.equal((await from(PASSWORD, "198.51.100.7")).status, 200, "the owner is not locked out");
});

test("a website cannot trick the setup into showing a key", async () => {
  await api("DELETE", `sites/localhost-${PORT}`); process.env.TEST_SECRET_KEY = "do-not-show";
  extra = { "/": pages["/"].replace(/content="[^"]*"/, 'content="env:TEST_SECRET_KEY"') };
  const { site } = await add(SITE); extra = {};
  assert.equal((await api("GET", `sites/${site}`)).data.siteName, "env:TEST_SECRET_KEY"); assert.doesNotMatch(await (await fetch(`${agent}/api/config`, { headers: { origin: SITE, connection: "close" } })).text(), /do-not-show/);
  await running.close(); running = await start(null, [], { sitesDir: dir, port: AGENT }); assert.doesNotMatch(await (await fetch(`${agent}/api/config`, { headers: { origin: SITE, connection: "close" } })).text(), /do-not-show/);
});

test("the WordPress plugin arrives ready to use", async () => {
  const { data } = await api("POST", "wordpress", { agent: "https://chat.example.com" }); const file = join(dir, "plugin.zip"); writeFileSync(file, data);
  execFileSync("unzip", ["-tq", file]); execFileSync("unzip", ["-oq", file, "-d", dir]);
  assert.match(readFileSync(join(dir, "site-support-agent/site-support-agent.php"), "utf8"), /SITE_SUPPORT_AGENT_DEFAULT = 'https:\/\/chat\.example\.com';/);
  for (const bad of ["https://a.b'; system('x'); //", "x", null]) assert.equal((await api("POST", "wordpress", { agent: bad })).status, 400);
});

test("questions for a phone number, WhatsApp or email", () => {
  const cases: [string, string | null][] = [["Can I message you on WhatsApp? What is the number?", "whatsapp"], ["whatsapp no", "whatsapp"], ["whats your phone number", "phone"], ["how can i call you", "phone"], ["What is your email address?", "email"], ["How do I contact you?", "any"], ["contact details", "any"],
    ["Do you have a phone number?", "phone"], ["What is the phone number of Clearwater Dental?", "phone"],
    ["What is the phone number of Private Person?", null], ["Dr Park phone number", null], ["Do I need a phone number?", null], ["What is the email address of your director?", null], ["How do I change my phone number?", null], ["Can I call you on Sunday?", null], ["What do you do with my email address?", null], ["Is there a WhatsApp plugin for stores?", null], ["How many phone numbers can the form store?", null], ["What is your returns policy?", null]];
  for (const [q, want] of cases) assert.equal(asksForContact(q, "Clearwater Dental"), want, q);
});
