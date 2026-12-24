// Loads the same shop into real databases and a real WordPress, then asks each one the same 20 questions without AI.
// Needs Docker. Usage: npm run test:databases -- [postgres pgvector mysql mariadb mongodb qdrant chroma weaviate pinecone api wordpress] [--keep]
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { promisify } from "node:util";
import { AiChain } from "../src/ai.ts";
import { answer } from "../src/answer.ts";
import { loadConfig, parseConfig } from "../src/config.ts";
import { connect } from "../src/connectors/sql.ts";
import { discover } from "../src/discover.ts";
import { Knowledge } from "../src/knowledge.ts";
import { mark, type Question } from "../eval/run.ts";

const run = promisify(execFile);
const docker = async (...args: string[]) => (await run("docker", args, { maxBuffer: 1e7 })).stdout.trim();
const content = (f: string) => JSON.parse(readFileSync(new URL(`../../demo-site/content/${f}.json`, import.meta.url), "utf8")) as Record<string, any>[];
const TABLES = { products: content("products"), faqs: content("faqs"), pages: content("pages") };
const questions = (JSON.parse(readFileSync(new URL("../eval/lampwright.json", import.meta.url), "utf8")) as { questions: Question[] }).questions;
const base = JSON.parse(readFileSync(new URL("../examples/lampwright-sqlite.json", import.meta.url), "utf8"));
const PASSWORD = "test-only";
const names: string[] = [];

async function container(name: string, args: string[]) {
  await docker("rm", "-f", name).catch(() => {});
  names.push(name);
  await docker("run", "-d", "--name", name, ...args);
}
async function retry<T>(what: string, fn: () => Promise<T>, seconds = 60): Promise<T> {
  for (let end = Date.now() + seconds * 1000; ; ) {
    try { return await fn(); } catch (e) { if (Date.now() > end) throw new Error(`${what}: ${(e as Error).message}`); await new Promise((r) => setTimeout(r, 700)); }
  }
}
const yesNo = new Set(["published", "in_stock", "dimmable"]);
const bool = (k: string, v: any) => (yesNo.has(k) && v !== null ? v === 1 : v);

async function ask(name: string, sources: any, anyUrl = false): Promise<Knowledge> {
  const config = parseConfig({ ...structuredClone(base), sources }, ".");
  const knowledge = new Knowledge(config);
  await knowledge.refresh((l) => console.log(`  ${name}: ${l}`));
  let right = 0;
  for (const t of questions) {
    const r = await answer(t.q, [], knowledge, config, new AiChain([]));
    const problem = mark(t, r, anyUrl);
    if (problem) console.log(`  ${name} WRONG ${t.q} <- ${problem} [${r.text.slice(0, 120).replace(/\n/g, " / ")}]`);
    else right++;
  }
  console.log(`${right >= 16 ? "PASS" : "FAIL"} ${name}: ${right} of ${questions.length} correct from ${knowledge.docs.length} documents`);
  if (right < 16) process.exitCode = 1;
  return knowledge;
}
const collections = (published: unknown) => structuredClone(base.sources[0].collections).map((c: any) => (c.where ? { ...c, where: { published } } : c));

/** Second, independent route: the database must give the same documents as the original SQLite file.
 *  Only "42.0" and "42" are treated as equal, because DECIMAL columns always print their decimals. */
function same(name: string, k: Knowledge, reference: Knowledge) {
  const print = (x: Knowledge) => x.docs.map((d) => JSON.stringify([d.title, d.url, d.price ?? null, d.sections]).replace(/(\d)\.0\b/g, "$1")).sort().join("\n");
  const ok = print(k) === print(reference);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}: documents identical to the original`);
  if (!ok) process.exitCode = 1;
}

async function sql(kind: "postgres" | "mysql", name: string, image: string, port: number, reference: Knowledge) {
  const pg = kind === "postgres";
  await container(name, [...(pg ? ["-e", `POSTGRES_PASSWORD=${PASSWORD}`] : ["-e", `MYSQL_ROOT_PASSWORD=${PASSWORD}`, "-e", "MYSQL_DATABASE=shop"]), "-p", `127.0.0.1:${port}:${pg ? 5432 : 3306}`, image]);
  const url = pg ? `postgres://postgres:${PASSWORD}@127.0.0.1:${port}/postgres` : `mysql://root:${PASSWORD}@127.0.0.1:${port}/shop?allowPublicKeyRetrieval=true`; // no TLS inside this computer
  let query: (q: string, p?: any[]) => Promise<any[]>, end: () => Promise<void>;
  await retry(name, async () => {
    if (pg) { const c = new (await import("pg")).default.Client(url); await c.connect(); query = async (q, p) => (await c.query(q, p)).rows; end = () => c.end(); }
    else { const c = await (await import("mysql2/promise")).createConnection(url); query = async (q, p) => (await c.query(q, p))[0] as any[]; end = () => c.end(); }
  }, 90);
  const q = pg ? '"' : "`";
  for (const [table, rows] of Object.entries(TABLES)) {
    const cols = Object.keys(rows[0]);
    const type = (c: string) => (yesNo.has(c) ? "BOOLEAN" : rows.some((r) => typeof r[c] === "number") ? "DECIMAL(10,1)" : "TEXT");
    await query!(`CREATE TABLE ${table} (${cols.map((c) => `${q}${c}${q} ${type(c)}`).join(", ")})`);
    for (const r of rows) await query!(`INSERT INTO ${table} VALUES (${cols.map((_, i) => (pg ? `$${i + 1}` : "?")).join(",")})`, cols.map((c) => bool(c, r[c])));
  }
  if (name.includes("pgvector")) { await query!("CREATE EXTENSION vector"); await query!("ALTER TABLE faqs ADD embedding vector(3)"); await query!("UPDATE faqs SET embedding = '[1,2,3]'"); }
  const print = async () => createHash("sha256").update(JSON.stringify([await query(`SELECT * FROM products ORDER BY slug`), await query(`SELECT * FROM faqs ORDER BY slug, published`), await query(`SELECT * FROM pages ORDER BY slug`)])).digest("hex");
  const before = await print();
  await ask(name, [{ type: kind, connection: url, collections: collections(true) }]).then((k) => same(name, k, reference));
  // Prove the read-only safeguard with an administrator login, the worst case.
  let refused = false;
  await connect({ type: kind, connection: url, collections: [] }, async (r) => { await r("DELETE FROM faqs", []).catch(() => { refused = true; }); });
  const ok = refused && (await print()) === before;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}: a write is refused even with an admin login, and the data is unchanged`);
  if (!ok) process.exitCode = 1;
  await end!();
}

async function mongo(reference: Knowledge) {
  await container("agent-test-mongo", ["-p", "127.0.0.1:45017:27017", "mongo:8"]);
  const { MongoClient } = await import("mongodb");
  const url = "mongodb://127.0.0.1:45017";
  const client = await retry("mongo", () => new MongoClient(url, { serverSelectionTimeoutMS: 1500 }).connect());
  for (const [t, rows] of Object.entries(TABLES)) await client.db("shop").collection(t).insertMany(rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, bool(k, v)]))));
  await client.close();
  const list = collections(true).map(({ table, ...c }: any) => ({ ...c, collection: table }));
  same("mongodb", await ask("mongodb", [{ type: "mongodb", connection: url, database: "shop", collections: list }]), reference);
}

/** The same rows as records of a vector database: the text in the payload, next to a vector. */
async function vector(engine: "qdrant" | "chroma" | "weaviate" | "pinecone", image: string, port: number, inside: number, env: string[], reference: Knowledge) {
  await container(`agent-test-${engine}`, [...env.flatMap((x) => ["-e", x]), "-p", `127.0.0.1:${port}:${inside}`, ...(engine === "pinecone" ? ["-p", "127.0.0.1:45181-45183:45181-55183"] : []), image]);
  let url = `http://127.0.0.1:${port}`;
  const call = async (method: string, path: string, body?: unknown, base = url) => { const r = await fetch(base + path, { method, headers: { "content-type": "application/json", "api-key": PASSWORD, authorization: `Bearer ${PASSWORD}`, "x-pinecone-api-version": "2025-10" }, body: body === undefined ? undefined : JSON.stringify(body) }); if (!r.ok) throw new Error(`${path} ${r.status} ${(await r.text()).slice(0, 200)}`); return r.json().catch(() => ({})) as any; };
  const uuid = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, vectorOf = (i: number) => [1, i / 100, 0.5, 0.25];
  if (engine === "pinecone") url = `http://127.0.0.1:${(await retry(engine, () => call("POST", "/indexes", { name: "shop", dimension: 4, metric: "cosine", spec: { serverless: { cloud: "aws", region: "us-east-1" } } }))).host.split(":").at(-1)}`;
  let n = 0;
  for (const [t, rows] of Object.entries(TABLES)) {
    const name = engine === "weaviate" ? t[0].toUpperCase() + t.slice(1) : t;
    const items = rows.map((r) => ({ id: uuid(++n), v: vectorOf(n), data: Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null).map(([k, v]) => [k, bool(k, v)])) }));
    await retry(`${engine} ${t}`, async () => {
      if (engine === "qdrant") { await call("PUT", `/collections/${name}`, { vectors: { size: 4, distance: "Cosine" } }).catch(() => {}); await call("PUT", `/collections/${name}/points?wait=true`, { points: items.map((i) => ({ id: i.id, vector: i.v, payload: i.data })) }); }
      if (engine === "chroma") { const { id } = await call("POST", "/api/v2/tenants/default_tenant/databases/default_database/collections", { name, get_or_create: true }); await call("POST", `/api/v2/tenants/default_tenant/databases/default_database/collections/${id}/upsert`, { ids: items.map((i) => i.id), embeddings: items.map((i) => i.v), metadatas: items.map((i) => i.data), documents: items.map(() => "text") }); }
      if (engine === "weaviate") { const r = await call("POST", "/v1/batch/objects", { objects: items.map((i) => ({ class: name, id: i.id, vector: i.v, properties: i.data })) }); const bad = r.find((x: any) => x.result?.errors); if (bad) throw new Error(JSON.stringify(bad.result.errors)); }
      if (engine === "pinecone") { await call("POST", "/vectors/upsert", { namespace: name, vectors: items.map((i) => ({ id: i.id, values: i.v, metadata: i.data })) }); if (Object.keys((await call("GET", `/vectors/list?namespace=${name}`)).vectors ?? {}).length < items.length) throw new Error("not stored yet"); }
    }, 90);
  }
  const list = collections(true).map(({ table, ...c }: any) => ({ ...c, collection: engine === "weaviate" ? table[0].toUpperCase() + table.slice(1) : table }));
  same(engine, await ask(engine, [{ type: "vector", engine, url, apiKey: PASSWORD, collections: list }]), reference);
}

/** A paged REST API in the style of Directus or Supabase, holding a key in a header. */
async function api(reference: Knowledge) {
  const server = createServer((req, res) => {
    const u = new URL(req.url!, "http://x");
    const rows = TABLES[u.pathname.slice(1) as keyof typeof TABLES];
    if (req.headers.authorization !== "Bearer test-only" || !rows) return void res.writeHead(403).end();
    const offset = Number(u.searchParams.get("offset")), limit = Number(u.searchParams.get("limit"));
    res.end(JSON.stringify({ data: rows.slice(offset, offset + Math.min(limit, 3)) }));
  }).listen(45080);
  const list = collections(1).map(({ table, ...c }: any) => ({ type: "json", from: `http://127.0.0.1:45080/${table}`, list: "data", headers: { authorization: "Bearer test-only" }, paging: { offset: "offset", limit: "limit", size: 3 }, ...c }));
  same("rest api", await ask("rest api", list), reference);
  server.close();
}

async function wordpress() {
  await docker("network", "create", "agent-test-net").catch(() => {});
  await container("agent-test-wpdb", ["--network", "agent-test-net", "-e", `MARIADB_ROOT_PASSWORD=${PASSWORD}`, "-e", "MARIADB_DATABASE=wp", "mariadb:lts"]);
  const env = ["-e", "WORDPRESS_DB_HOST=agent-test-wpdb", "-e", "WORDPRESS_DB_USER=root", "-e", `WORDPRESS_DB_PASSWORD=${PASSWORD}`, "-e", "WORDPRESS_DB_NAME=wp"];
  const plugin = new URL("../integrations/wordpress/", import.meta.url).pathname;
  const mount = ["-v", `${plugin}:/var/www/html/wp-content/plugins/site-support-agent:ro`];
  await container("agent-test-wp", ["--network", "agent-test-net", ...env, ...mount, "-p", "127.0.0.1:8089:80", "wordpress:latest"]);
  const url = "http://localhost:8089";
  const wp = (...args: string[]) => docker("run", "--rm", "--user", "33:33", "--network", "agent-test-net", "--volumes-from", "agent-test-wp", ...env, "-e", "HOME=/tmp", "wordpress:cli", "php", "-d", "memory_limit=512M", "/usr/local/bin/wp", ...args);
  await retry("wordpress", () => wp("core", "install", `--url=${url}`, "--title=Lampwright", "--admin_user=admin", `--admin_password=${PASSWORD}`, "--admin_email=a@example.com", "--skip-email"), 120);
  await wp("plugin", "install", "woocommerce", "--activate");
  // One PHP script instead of one container per row.
  const php = `
    foreach (get_posts(['post_type'=>['post','page'],'numberposts'=>-1,'post_status'=>'any']) as $p) wp_delete_post($p->ID, true);
    $d = json_decode(base64_decode('${Buffer.from(JSON.stringify(TABLES)).toString("base64")}'), true);
    foreach ($d['pages'] as $p) wp_insert_post(['post_type'=>'page','post_status'=>'publish','post_title'=>$p['title'],'post_name'=>$p['slug'],'post_content'=>$p['body']]);
    foreach ($d['faqs'] as $f) wp_insert_post(['post_type'=>'post','post_status'=>$f['published']?'publish':'draft','post_title'=>$f['question'],'post_content'=>$f['answer']]);
    foreach ($d['products'] as $l) { $p = new WC_Product_Simple(); $p->set_name($l['name']); $p->set_slug($l['slug']); if ($l['price']) $p->set_regular_price(str_replace(',', '', $l['price']));
      $p->set_stock_status($l['in_stock'] === 0 ? 'outofstock' : 'instock'); $p->set_description($l['description'].'<p>Height: '.$l['height_cm'].' cm</p>'.($l['weight_kg']?'<p>Weight: '.$l['weight_kg'].' kg</p>':'').'<p>Bulb: '.$l['bulb'].'</p><p>Outdoors: '.$l['outdoor'].'</p>'); $p->save(); }
    update_option('woocommerce_currency', 'INR'); update_option('woocommerce_price_num_decimals', 0); update_option('woocommerce_coming_soon', 'no'); update_option('site_support_agent_url', 'http://localhost:4000');`;
  await wp("eval", php);
  // Without "kind" the agent cannot know every product is a "lamp". It must say so rather than compare only two of them.
  const vague = parseConfig({ ...structuredClone(base), sources: [{ type: "wordpress", url, products: true }] }, ".");
  const k = new Knowledge(vague); await k.refresh();
  const guess = await answer("What's your cheapest lamp?", [], k, vague, new AiChain([]));
  const honest = guess.kind === "unknown" || /Kulfi/.test(guess.text);
  console.log(`${honest ? "PASS" : "FAIL"} wordpress: no wrong "cheapest" when product names are unclear`);
  if (!honest) process.exitCode = 1;
  await ask("wordpress (plain links)", [{ type: "wordpress", url, products: true, kind: "lamp" }], true);
  await wp("eval", "global $wp_rewrite; $wp_rewrite->set_permalink_structure('/%postname%/'); $wp_rewrite->flush_rules(false);");
  await ask("wordpress (named links)", [{ type: "wordpress", url, products: true, kind: "lamp" }], true);
  // The same shop, set up from nothing but its address.
  const found = await discover(url);
  await ask(`wordpress, set up by address only (${found.raw.sources[0].type})`, found.raw.sources, true);
  // WooCommerce sends the first admin action after its installation to a setup page, which would silently end this one.
  await wp("transient", "delete", "_wc_activation_redirect").catch(() => {});
  await wp("plugin", "activate", "site-support-agent");
  const html = await (await fetch(url)).text();
  const ok = /src=['"]http:\/\/localhost:4000\/widget\.js/.test(html);
  console.log(`${ok ? "PASS" : "FAIL"} wordpress: the plugin adds the chat to the page`);
  if (!ok) process.exitCode = 1;
}

const args = process.argv.slice(2), only = args.filter((a) => !a.startsWith("--"));
const reference = new Knowledge(loadConfig(new URL("../examples/lampwright-sqlite.json", import.meta.url).pathname));
await reference.refresh();
const jobs: Record<string, () => Promise<unknown>> = {
  postgres: () => sql("postgres", "agent-test-postgres", "postgres:18-alpine", 45432, reference),
  pgvector: () => sql("postgres", "agent-test-pgvector", "pgvector/pgvector:pg18", 45433, reference),
  qdrant: () => vector("qdrant", "qdrant/qdrant", 45333, 6333, [`QDRANT__SERVICE__API_KEY=${PASSWORD}`], reference),
  chroma: () => vector("chroma", "chromadb/chroma", 45334, 8000, [], reference),
  weaviate: () => vector("weaviate", "semitechnologies/weaviate", 45335, 8080, ["AUTHENTICATION_APIKEY_ENABLED=true", `AUTHENTICATION_APIKEY_ALLOWED_KEYS=${PASSWORD}`, "AUTHENTICATION_APIKEY_USERS=test", "PERSISTENCE_DATA_PATH=/tmp/w", "DEFAULT_VECTORIZER_MODULE=none", "CLUSTER_HOSTNAME=node1"], reference),
  pinecone: () => vector("pinecone", "ghcr.io/pinecone-io/pinecone-local", 45180, 45180, ["PORT=45180", "PINECONE_HOST=localhost"], reference),
  mysql: () => sql("mysql", "agent-test-mysql", "mysql:8.4", 45306, reference),
  mariadb: () => sql("mysql", "agent-test-mariadb", "mariadb:lts", 45307, reference),
  mongodb: () => mongo(reference), api: () => api(reference), wordpress,
};
await Promise.all(Object.entries(jobs).filter(([n]) => !only.length || only.includes(n)).map(([n, job]) => job().catch((e) => { process.exitCode = 1; console.log(`FAIL ${n}: ${e.message.slice(0, 1200)}`); })));
if (!args.includes("--keep")) for (const n of names) await docker("rm", "-f", "-v", n);
