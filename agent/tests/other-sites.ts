// Three made-up businesses, each with another database, another structure and another kind of website, and the real chat on each.
// Needs Docker and Chrome. Usage: npm run test:sites -- [clinic software restaurant] [--ai] [--keep]
// --ai uses the free models from .env; --keep leaves everything running so that you can try the chats yourself.
import { execFile } from "node:child_process";
import { createServer, type Server } from "node:http";
import { promisify } from "node:util";
import { chromium, type Browser } from "@playwright/test";
import { mark, type Question } from "../eval/run.ts";
import { teamFromEnv } from "../src/ai.ts";
import { loadConfig, parseConfig } from "../src/config.ts";
import { Store } from "../src/limits.ts";
import { start, type Running } from "../src/server.ts";

const args = process.argv.slice(2), only = args.filter((a) => !a.startsWith("--")), withAi = args.includes("--ai"), keep = args.includes("--keep");
const docker = async (...a: string[]) => (await promisify(execFile)("docker", a)).stdout.trim();
const PASSWORD = "test-only";
let failed = 0;
const check = (ok: unknown, what: string) => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"} ${what}`); };
const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;");
async function retry<T>(fn: () => Promise<T>, seconds = 90): Promise<T> {
  for (const end = Date.now() + seconds * 1000; ; ) try { return await fn(); } catch (e) { if (Date.now() > end) throw e; await new Promise((r) => setTimeout(r, 700)); }
}
const container = async (name: string, ...a: string[]) => { await docker("rm", "-f", "-v", name).catch(() => {}); await docker("run", "-d", "--name", name, ...a); };

interface Site {
  port: number; agent: number; container: string; config: any; questions: Question[];
  seed(): Promise<void>; page(path: string, tag: string): string | null; headers?: Record<string, string>;
  /** One question whose source page must really show this text. */
  proof: [string, RegExp];
}

// 1. A dental clinic. PostgreSQL: linked tables behind views, JSON columns, price ranges, opening hours one row per day.
const CATEGORIES = ["Check-ups", "Cosmetic", "Restorative"];
const TREATMENTS = [
  ["check-up", "Check-up and clean", 0, 65, null, 40, { about: "An examination, two X-rays and a scale and polish.", aftercare: ["Do not eat for 30 minutes afterwards."] }],
  ["whitening", "Tooth whitening", 1, 295, null, 60, { about: "Trays made for your teeth and gel to use at home for two weeks. Not suitable during pregnancy.", aftercare: ["Avoid coffee, tea and red wine for 48 hours."] }],
  ["implant", "Dental implant", 2, 1900, 2600, 90, { about: "A titanium post that replaces a missing root. It needs three visits over four months.", aftercare: ["Eat soft food for 7 days.", "Do not smoke for two weeks."] }],
  ["filling", "White filling", 2, 90, 160, 30, { about: "A tooth-coloured filling, matched to your own teeth.", aftercare: ["Wait until the numbness has gone before you eat."] }],
] as const;
const DENTISTS = [["amara-osei", "Dr Amara Osei", "Principal dentist", ["English", "French"], ["Monday", "Tuesday", "Thursday"]], ["lin-park", "Dr Lin Park", "Implant dentist", ["English", "Korean"], ["Wednesday", "Friday"]]] as const;
const HOURS = [["Monday", "08:30", "18:00"], ["Tuesday", "08:30", "18:00"], ["Wednesday", "08:30", "20:00"], ["Thursday", "08:30", "18:00"], ["Friday", "08:30", "16:00"]];
const CLINIC_PAGES = [
  ["missed-appointments", "Missed appointments", { sections: [{ heading: "Changing your visit", text: "Please give us 24 hours' notice. With less notice we charge a £25 fee." }] }],
  ["emergencies", "Dental emergencies", { sections: [{ heading: "Severe pain or a knocked-out tooth", text: "Call us before 10 am and we will see you the same day. A knocked-out tooth should be kept in milk." }] }],
] as const;
const clinicShell = (title: string, body: string, tag: string) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title} | Clearwater Dental</title><link rel="stylesheet" href="/style.css"><header><a href="/">Clearwater Dental</a><nav><a href="/treatments">Treatments</a> <a href="/dentists">Dentists</a> <a href="/opening-hours">Opening hours</a></nav></header><main><h1>${title}</h1>${body}</main>${tag}</html>`;
const clinic: Site = {
  port: 6101, agent: 4101, container: "agent-site-postgres",
  headers: { "content-security-policy": "default-src 'none'; style-src 'self'; script-src http://localhost:4101; connect-src http://localhost:4101" },
  config: {
    siteName: "Clearwater Dental", about: "treatments, prices, dentists and appointments", contact: { phone: "+44 20 7946 0000", url: "http://localhost:6101/contact" }, accent: "#0b5c7a",
    suggestions: ["How much is a check-up?", "When are you open?", "What if I miss my appointment?"],
    sources: [{ type: "postgres", connection: `postgres://postgres:${PASSWORD}@127.0.0.1:56101/postgres`, collections: [
      { table: "clinic.v_treatment", kind: "treatment", title: "{name}", url: "/treatments/{slug}", price: "single_price", currency: "£", body: ["Category: {category}", "Price: £{single_price}", "Price: £{price_from} to £{price_to}", "Length of visit: {minutes} minutes", "{info.about}", "Aftercare: {info.aftercare}"], where: { is_active: true } },
      { table: "clinic.v_dentist", title: "{name}", url: "/dentists#{slug}", body: ["{role}", "Languages: {languages}", "Works on: {days}"] },
      { table: "clinic.v_hours", title: "Opening hours", url: "/opening-hours", body: ["{hours}", "Closed on Saturday and Sunday."] },
      { table: "clinic.page", title: "{title}", url: "/info/{slug}", body: ["{doc.sections}"] },
    ] }],
  },
  async seed() {
    await container(this.container, "-e", `POSTGRES_PASSWORD=${PASSWORD}`, "-p", "127.0.0.1:56101:5432", "postgres:18-alpine");
    const { default: pg } = await import("pg");
    const db = await retry(async () => { const c = new pg.Client(this.config.sources[0].connection); await c.connect(); return c; });
    await db.query(`CREATE SCHEMA clinic;
      CREATE TABLE clinic.category (id int PRIMARY KEY, name text);
      CREATE TABLE clinic.treatment (id serial PRIMARY KEY, slug text, name text, category_id int REFERENCES clinic.category, price_from numeric(8,2), price_to numeric(8,2), minutes int, info jsonb, is_active boolean);
      CREATE TABLE clinic.dentist (id serial PRIMARY KEY, slug text, name text, role text, languages text[]);
      CREATE TABLE clinic.dentist_day (dentist_id int REFERENCES clinic.dentist, day text);
      CREATE TABLE clinic.opening (n serial, day text, opens time, closes time);
      CREATE TABLE clinic.page (slug text, title text, doc jsonb);
      CREATE TABLE clinic.patient (name text, phone text); INSERT INTO clinic.patient VALUES ('Private Person', '07700 900123');
      CREATE VIEW clinic.v_treatment AS SELECT t.*, c.name AS category, CASE WHEN price_to IS NULL THEN price_from END AS single_price FROM clinic.treatment t JOIN clinic.category c ON c.id = t.category_id;
      CREATE VIEW clinic.v_dentist AS SELECT d.*, (SELECT string_agg(day, ', ') FROM clinic.dentist_day x WHERE x.dentist_id = d.id) AS days FROM clinic.dentist d;
      CREATE VIEW clinic.v_hours AS SELECT string_agg(day || ': ' || to_char(opens, 'HH24:MI') || ' to ' || to_char(closes, 'HH24:MI'), E'\\n' ORDER BY n) AS hours FROM clinic.opening;`);
    for (const [i, c] of CATEGORIES.entries()) await db.query("INSERT INTO clinic.category VALUES ($1, $2)", [i, c]);
    for (const [slug, name, cat, from, to, min, info] of TREATMENTS) await db.query("INSERT INTO clinic.treatment (slug, name, category_id, price_from, price_to, minutes, info, is_active) VALUES ($1,$2,$3,$4,$5,$6,$7,true)", [slug, name, cat, from, to, min, info]);
    await db.query("INSERT INTO clinic.treatment (slug, name, category_id, price_from, minutes, info, is_active) VALUES ('laser','Laser gum therapy',2,10,30,'{\"about\":\"No longer offered.\"}',false)");
    for (const [slug, name, role, lang, days] of DENTISTS) { const id = (await db.query("INSERT INTO clinic.dentist (slug, name, role, languages) VALUES ($1,$2,$3,$4) RETURNING id", [slug, name, role, lang])).rows[0].id; for (const d of days) await db.query("INSERT INTO clinic.dentist_day VALUES ($1,$2)", [id, d]); }
    for (const h of HOURS) await db.query("INSERT INTO clinic.opening (day, opens, closes) VALUES ($1,$2,$3)", h);
    for (const p of CLINIC_PAGES) await db.query("INSERT INTO clinic.page VALUES ($1,$2,$3)", [...p]);
    await db.end();
  },
  page(path, tag) {
    if (path === "/style.css") return "body{font:17px/1.6 Georgia,serif;margin:0;color:#12313d}header{background:#e6f1f5;padding:18px 24px;display:flex;gap:28px;flex-wrap:wrap}main{padding:24px;max-width:720px}";
    const t = TREATMENTS.find((x) => path === `/treatments/${x[0]}`), i = CLINIC_PAGES.find((x) => path === `/info/${x[0]}`);
    if (t) return clinicShell(t[1], `<p>Price: £${t[3]}${t[4] ? ` to £${t[4]}` : ""}</p><p>Length of visit: ${t[5]} minutes</p><p>${esc(t[6].about)}</p><p>${esc(t[6].aftercare.join(" "))}</p>`, tag);
    if (i) return clinicShell(i[1], i[2].sections.map((s) => `<h2>${esc(s.heading)}</h2><p>${esc(s.text)}</p>`).join(""), tag);
    if (path === "/opening-hours") return clinicShell("Opening hours", HOURS.map((h) => `<p>${h[0]}: ${h[1]} to ${h[2]}</p>`).join(""), tag);
    if (path === "/dentists") return clinicShell("Dentists", DENTISTS.map((d) => `<h2 id="${d[0]}">${d[1]}</h2><p>${d[2]}. Languages: ${d[3].join(", ")}. Works on: ${d[4].join(", ")}.</p>`).join(""), tag);
    if (["/", "/treatments", "/contact"].includes(path)) return clinicShell(path === "/contact" ? "Contact" : "Gentle dentistry in Harbour Street", `<ul>${TREATMENTS.map((x) => `<li><a href="/treatments/${x[0]}">${x[1]}</a>`).join("")}</ul>`, tag);
    return null;
  },
  proof: ["How much is a check-up?", /£65/],
  questions: [
    { q: "How much is a check-up?", expect: "answer", must: ["65"], url: "/treatments/check-up" }, { q: "What does an implant cost?", expect: "answer", must: ["1,?900", "2,?600"], url: "/treatments/implant" },
    { q: "Can I drink coffee after whitening?", expect: "answer", must: ["48"], url: "/treatments/whitening" }, { q: "What time do you close on Wednesday?", expect: "answer", must: ["20:00|8 ?pm"], url: "/opening-hours" },
    { q: "Which languages does Dr Park speak?", expect: "answer", must: ["Korean"], url: "/dentists" }, { q: "What happens if I cancel with less than 24 hours notice?", expect: "answer", must: ["25"], url: "/info/missed-appointments" },
    { q: "What should I do with a knocked-out tooth?", expect: "answer", must: ["milk"], url: "/info/emergencies" }, { q: "which treatment is the cheapest", expect: "answer", must: ["Check-up", "65"] },
    { q: "Do you offer laser gum therapy?", expect: "unknown" }, { q: "What is the phone number of Private Person?", expect: "unknown" },
  ],
};

// 2. A software company. MongoDB: nested documents, lists, text from a block editor, prices in cents. A single-page app.
const PLANS = [
  { key: "starter", name: "Starter", pricing: { monthly: { amount: 1900 }, yearly: { amount: 19000 } }, limits: { seats: 3, storage: "50 GB" }, features: ["Shared inbox", "Email support"] },
  { key: "team", name: "Team", pricing: { monthly: { amount: 4950 }, yearly: { amount: 49500 } }, limits: { seats: 15, storage: "500 GB" }, features: ["Shared inbox", "Approval steps", "Chat support"] },
  { key: "enterprise", name: "Enterprise", pricing: { monthly: { amount: null } }, limits: { storage: "Unlimited" }, features: ["Single sign-on", "Audit log", "A named contact"] },
];
const p = (...t: string[]) => ({ type: "paragraph", version: 1, children: t.map((text, i) => ({ type: "text", text, ...(i % 2 && { marks: ["bold"] }) })) }), h = (text: string) => ({ type: "heading", level: 2, children: [{ type: "text", text }] });
const ARTICLES = [
  { slug: "cancel", title: "Cancel your subscription", body: [p("Open Settings, then ", "Billing", ", and choose Cancel plan."), h("What happens to your data"), p("You can use Tallydesk until the end of the paid period. We delete your data ", "60 days", " after that.")], meta: { status: "live" } },
  { slug: "import", title: "Import from a spreadsheet", body: [p("Upload a CSV or XLSX file of up to ", "20 MB", "."), { type: "list", children: [{ type: "listItem", children: [{ type: "text", text: "The first row must hold the column names." }] }, { type: "listItem", children: [{ type: "text", text: "Dates must be written as YYYY-MM-DD." }] }] }], meta: { status: "live" } },
  { slug: "security", title: "Where your data is stored", body: [p("All data is stored in Frankfurt, Germany, and encrypted with AES-256.")], meta: { status: "live" } },
  { slug: "trial", title: "Free trial", body: [p("Every plan starts with a ", "14-day", " free trial. No card is needed.")], meta: { status: "live" } },
  { slug: "price-rise", title: "Price rise in March", body: [p("Draft: Starter goes up to $29.")], meta: { status: "draft" } },
];
const flat = (n: any): string => (Array.isArray(n) ? n.map(flat).join("") : n.text !== undefined ? n.text : `${flat(n.children)}\n`);
const software: Site = {
  port: 6102, agent: 4102, container: "agent-site-mongo",
  config: {
    siteName: "Tallydesk", about: "plans, billing and how to use Tallydesk", contact: { email: "help@tallydesk.example" }, accent: "#c8f169",
    suggestions: ["What does the Team plan cost?", "How do I cancel?", "Is there a free trial?"],
    sources: [{ type: "mongodb", connection: "mongodb://127.0.0.1:56102", database: "tallydesk", collections: [
      { collection: "plans", kind: "plan", title: "{name} plan", url: "/pricing/{key}", price: "pricing.monthly.amount/100", currency: "$", body: ["Price per month: ${pricing.monthly.amount/100}", "Price per year: ${pricing.yearly.amount/100}", "Seats: {limits.seats}", "Storage: {limits.storage}", "Includes: {features}"] },
      { collection: "articles", title: "{title}", url: "/help/{slug}", body: ["{body}"], where: { "meta.status": "live" } },
    ] }],
  },
  async seed() {
    await container(this.container, "-p", "127.0.0.1:56102:27017", "mongo:8");
    const { MongoClient } = await import("mongodb");
    const c = await retry(() => new MongoClient("mongodb://127.0.0.1:56102", { serverSelectionTimeoutMS: 1500 }).connect());
    await c.db("tallydesk").collection("plans").insertMany(structuredClone(PLANS)); await c.db("tallydesk").collection("articles").insertMany(structuredClone(ARTICLES)); await c.close();
  },
  // Every address returns the same empty page; the browser draws the content, as React or Vue would.
  page(path, tag) {
    if (/\.\w+$/.test(path)) return null;
    const pages = Object.fromEntries([["/", ["Tallydesk", "The calm way to run a finance team."]], ...PLANS.map((x) => [`/pricing/${x.key}`, [`${x.name} plan`, `${x.pricing.monthly.amount ? `$${x.pricing.monthly.amount / 100} per month` : "Talk to us"}. ${x.features.join(", ")}`]]), ...ARTICLES.filter((a) => a.meta.status === "live").map((a) => [`/help/${a.slug}`, [a.title, flat(a.body)]])]);
    return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Tallydesk</title><style>html{color-scheme:dark}body{margin:0;background:#0d0f0c;color:#e9eee2;font:18px/1.6 system-ui}nav{display:flex;flex-wrap:wrap;gap:20px;padding:20px 28px;border-bottom:1px solid #2b3026}nav a{color:#c8f169}#app{padding:48px 28px;max-width:680px;white-space:pre-line}</style><nav>${Object.keys(pages).slice(0, 6).map((x) => `<a href="${x}">${esc(pages[x][0])}</a>`).join("")}</nav><div id="app"></div><script>const P=${JSON.stringify(pages).replace(/</g, "\\u003c")};function draw(){const x=P[location.pathname]||["Not found",""];const a=document.getElementById("app");a.replaceChildren(Object.assign(document.createElement("h1"),{textContent:x[0]}),Object.assign(document.createElement("p"),{textContent:x[1]}))}document.querySelector("nav").onclick=e=>{const l=e.target.closest("a");if(l){e.preventDefault();history.pushState({},"",l.href);draw()}};onpopstate=draw;draw()</script>${tag}</html>`;
  },
  proof: ["How do I cancel my subscription?", /60 days/],
  questions: [
    { q: "How do I cancel my subscription?", expect: "answer", must: ["Billing"], url: "/help/cancel" }, { q: "When do you delete my data after I cancel?", expect: "answer", must: ["60 days"], url: "/help/cancel" },
    { q: "What does the Team plan cost per month?", expect: "answer", must: ["49\\.50?\\b"], mustNot: ["4,?950\\b"], url: "/pricing/team" }, { q: "How many seats are in the Starter plan?", expect: "answer", must: ["\\b3\\b"], url: "/pricing/starter" },
    { q: "Is there a free trial?", expect: "answer", must: ["14"], url: "/help/trial" }, { q: "Where is my data stored?", expect: "answer", must: ["Frankfurt"], url: "/help/security" },
    { q: "How should dates be written in the import file?", expect: "answer", must: ["YYYY-MM-DD"], url: "/help/import" }, { q: "What is your cheapest plan?", expect: "answer", must: ["Starter", "\\$19\\b"] },
    { q: "Will the price rise in March?", expect: "unknown" }, { q: "Do you have an Android app?", expect: "unknown" },
  ],
};

// 3. A restaurant. MySQL: short old column names, codes, prices stored as text, HTML in columns, Hindi. An old page with rough styles.
const MENU = [
  [11, "Dal makhani", "₹ 320.00", "MN", "Y", "A", "<p>Black lentils cooked for <b>18 hours</b> with butter and cream.</p><p>Contains milk.</p>"],
  [12, "Laal maas", "₹ 540.00", "MN", "N", "A", "<p>Rajasthani mutton curry with Mathania chillies. <i>Very hot.</i></p>"],
  [13, "Paneer tikka", "₹ 360.00", "ST", "Y", "A", "<p>Cottage cheese from the clay oven. Contains milk. Can be made <strong>without onion or garlic</strong>.</p>"],
  [14, "Family thali", "₹ 1,450.00", "MN", "Y", "A", "<p>Six dishes, rice and bread for <b>four people</b>.</p>"],
  [15, "Prawn curry", "₹ 600.00", "MN", "N", "X", "<p>Taken off the menu.</p>"],
] as const;
const INFO = [
  ["timing", "Opening times", "<ul><li>Lunch: 12:00 to 15:30</li><li>Dinner: 19:00 to 23:00</li></ul><p>We are closed on Tuesdays.</p>"],
  ["booking", "Table booking", "<p>Call us to book a table. We keep your table for 15 minutes.</p><p>For groups of more than 10 people we take a deposit of ₹2,000.</p>"],
  ["delivery", "Home delivery", "<p>We deliver within 6 km. Delivery is free above ₹800, otherwise it costs ₹40.</p>"],
  ["parking", "पार्किंग", "<p>रेस्टोरेंट के पीछे 20 गाड़ियों के लिए मुफ़्त पार्किंग है।</p>"],
] as const;
const restaurant: Site = {
  port: 6103, agent: 4103, container: "agent-site-mysql",
  config: {
    siteName: "Masala Junction", about: "our menu, timings, table booking and delivery", contact: { phone: "+91 00000 00000" }, accent: "#9c2a10",
    suggestions: ["What are your timings?", "Do you deliver?", "Which dishes are vegetarian?"],
    sources: [{ type: "mysql", connection: `mysql://root:${PASSWORD}@127.0.0.1:56103/mj?allowPublicKeyRetrieval=true`, collections: [
      { table: "vw_menu", kind: "dish", title: "{itm_nm}", url: "/menu.php?item={itm_id}", price: "itm_prc", currency: "₹", body: ["Course: {cat_nm}", "Price: {itm_prc}", "{veg_yn?Vegetarian:Not vegetarian}", "{itm_dsc}"], where: { itm_sts: "A" } },
      { table: "tbl_info", title: "{inf_ttl}", url: "/info.php#{inf_cd}", body: ["{inf_txt}"] },
    ] }],
  },
  async seed() {
    await container(this.container, "-e", `MYSQL_ROOT_PASSWORD=${PASSWORD}`, "-e", "MYSQL_DATABASE=mj", "-p", "127.0.0.1:56103:3306", "mysql:8.4");
    const { createConnection } = await import("mysql2/promise");
    const db = await retry(() => createConnection({ uri: this.config.sources[0].connection, charset: "utf8mb4", multipleStatements: true }));
    await db.query(`CREATE TABLE tbl_cat (cat_cd CHAR(2), cat_nm VARCHAR(40)); INSERT INTO tbl_cat VALUES ('MN','Main course'),('ST','Starter');
      CREATE TABLE tbl_menu (itm_id INT, itm_nm VARCHAR(80), itm_prc VARCHAR(20), cat_cd CHAR(2), veg_yn CHAR(1), itm_sts CHAR(1), itm_dsc TEXT) CHARSET utf8mb4;
      CREATE TABLE tbl_info (inf_cd VARCHAR(20), inf_ttl VARCHAR(80), inf_txt TEXT) CHARSET utf8mb4;
      CREATE VIEW vw_menu AS SELECT m.*, c.cat_nm FROM tbl_menu m JOIN tbl_cat c ON c.cat_cd = m.cat_cd;`);
    await db.query("INSERT INTO tbl_menu VALUES ?", [MENU]); await db.query("INSERT INTO tbl_info VALUES ?", [INFO]); await db.end();
  },
  // No doctype, a <base> address, tables for layout, and styles that hit every element on the page.
  page(path, tag) {
    if (!["/", "/menu.php", "/info.php"].includes(path)) return null;
    const body = path === "/info.php" ? INFO.map((x) => `<h2 id="${x[0]}">${x[1]}</h2>${x[2]}`).join("") : MENU.filter((m) => m[5] === "A").map((m) => `<tr><td><b>${m[1]}</b>${m[6]}<td>${m[2]}`).join("");
    return `<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><base href="http://localhost:6103/"><title>Masala Junction</title><style>*{letter-spacing:.5px}body{background:#fff6e5;font-family:"Times New Roman";color:#521;margin:12px}div{text-transform:uppercase;font-size:9px;color:#fff;line-height:3;text-align:center;overflow:hidden;transform:none;visibility:visible}button,textarea,a{background:red!important;float:left;font-size:30px!important}h2{color:#b30}table{border:3px double #b30;width:100%}</style></head><body><center><font size="6">Masala Junction</font><p><a href="menu.php">Menu</a> <a href="info.php">Info</a></center><table>${path === "/info.php" ? "<tr><td>" : ""}${body}</table>${tag}</body></html>`;
  },
  proof: ["Do you deliver to my home?", /6 km/],
  questions: [
    { q: "What are your timings?", expect: "answer", must: ["12:00", "23:00"], url: "/info.php#timing" }, { q: "Are you open on Tuesday?", expect: "answer", must: ["closed on Tuesday"], url: "/info.php#timing" },
    { q: "How much is dal makhani?", expect: "answer", must: ["320"], url: "item=11" }, { q: "Is the laal maas vegetarian?", expect: "answer", must: ["not vegetarian|no\\b"], url: "item=12" },
    { q: "Can I get paneer tikka without garlic?", expect: "answer", must: ["without onion or garlic|yes"], url: "item=13" }, { q: "What does delivery cost?", expect: "answer", must: ["40", "800"], url: "/info.php#delivery" },
    { q: "Do I pay a deposit for a group of 12 people?", expect: "answer", must: ["2,?000"], url: "/info.php#booking" }, { q: "What is the most expensive dish?", expect: "answer", must: ["Family thali", "1,?450"] },
    { q: "पार्किंग है क्या?", expect: "answer", must: ["20"], url: "/info.php#parking" },
    { q: "Do you have prawn curry?", expect: "unknown" }, { q: "Do you serve alcohol?", expect: "unknown" },
  ],
};

const store = withAi ? new Store(loadConfig(new URL("../examples/lampwright-sqlite.json", import.meta.url).pathname).dataDir) : undefined; // the real allowance is shared
async function run(name: string, s: Site, browser: Browser): Promise<{ agent: Running; web: Server }> {
  await s.seed();
  const origin = `http://localhost:${s.port}`, tag = `<script src="http://localhost:${s.agent}/widget.js" defer></script>`;
  const web = createServer((req, res) => {
    const path = new URL(req.url!, origin).pathname, body = s.page(path, tag);
    res.writeHead(body === null ? 404 : 200, { "content-type": path.endsWith(".css") ? "text/css" : "text/html; charset=utf-8", ...s.headers }).end(body ?? "Not found");
  }).listen(s.port);
  const config = { ...parseConfig({ siteUrl: origin, ...s.config }, "."), port: s.agent, dataDir: store ? loadConfig(new URL("../examples/lampwright-sqlite.json", import.meta.url).pathname).dataDir : ":memory:" };
  const agent = await start({ ...config, limits: { ...config.limits, perVisitorPerHour: 60 } }, withAi ? teamFromEnv() : [], { store, vectors: withAi });
  let right = 0;
  for (const t of s.questions) {
    const r = await (await fetch(`http://localhost:${s.agent}/api/chat`, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ message: t.q, visitor: `test-${name}-${right}-0000` }) })).json() as any;
    const problem = mark(t, { sources: [], ...r });
    if (problem) console.log(`     ${name}: ${t.q} <- ${problem} [${String(r.text).slice(0, 170).replace(/\n/g, " / ")}]`); else right++;
  }
  check(right >= Math.ceil(s.questions.length * 0.8), `${name}: ${right} of ${s.questions.length} correct from ${agent.knowledge.docs.length} documents`);

  // The real chat, on that site, in a real browser.
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } }), errors: string[] = [], last = page.locator("#support-agent .bot").last();
  page.on("pageerror", (e) => errors.push(String(e))); page.on("console", (m) => m.type() === "error" && !/favicon/.test(m.location().url) && errors.push(m.text()));
  await page.goto(origin); await page.getByRole("button", { name: "Ask a question" }).click();
  const say = async (q: string) => { await page.locator("#support-agent #q").fill(q); await page.keyboard.press("Enter"); await page.waitForFunction(() => !document.querySelector("#support-agent")!.shadowRoot!.querySelector(".wait"), undefined, { timeout: 45_000 }); };
  await say(s.proof[0]);
  const look = await last.evaluate((e) => { const c = getComputedStyle(e); return [c.fontSize, c.textTransform, c.letterSpacing, c.textAlign, c.lineHeight].join(" "); });
  check(look === "16px none normal start 24.8px", `${name}: the site's own styles do not reach the chat (${look})`);
  await page.waitForTimeout(400); // the opening animation
  check(await page.locator("#support-agent .panel").evaluate((e) => getComputedStyle(e).opacity) === "1", `${name}: the chat is solid, not see-through`);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/site-${name}.png` });
  const [link] = await Promise.all([page.waitForEvent("popup", { timeout: 1500 }).catch(() => page), last.locator(".src a").first().click()]);
  await link.waitForLoadState(); await link.waitForTimeout(200);
  check(s.proof[1].test(await link.evaluate(() => document.body.innerText)), `${name}: the source link opens a page that shows the answer (${new URL(link.url()).pathname})`);
  await page.waitForFunction(() => document.querySelector("#support-agent")); if (!(await page.locator("#support-agent .panel").isVisible())) await page.getByRole("button", { name: "Ask a question" }).click();
  await say("Do you sell helicopters?"); check(/I don't know/.test((await last.textContent())!) && await last.locator(".chips a").count(), `${name}: "I don't know" with a contact`);
  check(!errors.length, `${name}: no browser errors ${errors.slice(0, 2)}`);
  const phone = await (await browser.newContext({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true })).newPage(); await phone.goto(origin);
  await phone.getByRole("button", { name: "Ask a question" }).tap(); await phone.getByRole("button", { name: s.config.suggestions[0] }).tap(); await phone.waitForTimeout(600);
  const box = (await phone.locator("#support-agent .panel").boundingBox())!; check(box.x === 0 && Math.round(box.width) === 320 && Math.round(box.height) === 640, `${name}: fills a 320 px phone`);
  if (process.env.SHOTS) await phone.screenshot({ path: `${process.env.SHOTS}/site-${name}-phone.png` });
  return { agent, web };
}

const sites = { clinic, software, restaurant }, browser = await chromium.launch({ channel: "chrome" });
const running = await Promise.all(Object.entries(sites).filter(([n]) => !only.length || only.includes(n)).map(([n, s]) => run(n, s, browser).catch((e) => { failed++; console.log(`FAIL ${n}: ${e.message.slice(0, 500)}`); })));
await browser.close();
console.log(failed ? `${failed} failed` : "all passed");
if (keep) console.log("Still running: http://localhost:6101 (clinic), http://localhost:6102 (software), http://localhost:6103 (restaurant). Ctrl+C stops the sites; the databases stay until the next run.");
else { for (const r of running) if (r) { r.web.closeAllConnections(); r.web.close(); await r.agent.close().catch(() => {}); } for (const s of Object.values(sites)) await docker("rm", "-f", "-v", s.container).catch(() => {}); process.exit(failed ? 1 : 0); }
