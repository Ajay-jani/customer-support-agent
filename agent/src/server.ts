// The web service: the chat address, the widget file, the setup page and a health check. No framework needed for these routes.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { AiChain, PLATFORMS, teamFromEnv, type Model, type Team } from "./ai.ts";
import { Budget } from "./budget.ts";
import { ConfigError, loadConfig, type Config } from "./config.ts";
import type { Knowledge } from "./knowledge.ts";
import { Store } from "./limits.ts";
import { Setup } from "./setup.ts";
import { Site } from "./site.ts";

const MAX_BODY = 16_000;
const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`);

export interface Running { server: Server; knowledge: Knowledge; sites: Map<string, Site>; setup: Setup | null; close(): Promise<void> }
interface Options { store?: Store; vectors?: boolean; hedgeMs?: number; budgetMs?: number; /** The folder of websites added on the setup page. */ sitesDir?: string; port?: number; trustProxy?: boolean }

const page = (name: string) => readFileSync(new URL(`../setup/${name}`, import.meta.url));
const CSP = "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; ";

/** `config` is a website set up by hand with a file; it may be null when every website is added on the setup page. */
export async function start(config: Config | null, models: Model[] | Team, options: Options = {}): Promise<Running> {
  const sites = new Map<string, Site>();
  const port = options.port ?? config?.port ?? 4000, trustProxy = options.trustProxy ?? config?.trustProxy ?? false;
  // The free AI allowance belongs to the keys, so all websites draw on one shared budget.
  let ai: AiChain | undefined, budget: Budget | undefined, shared: Store | undefined;
  const useAi = (store: Store) => (ai ??= new AiChain(models, { waitMs: 12_000, ...options, budget: (budget = new Budget(store.db)), log }));
  let modelDir: string | null = null;

  let main: Site | undefined;
  if (config) {
    main = new Site(config, useAi, log, options.store);
    sites.set("main", main);
    if (options.vectors && config.vectors) modelDir = config.dataDir;
    await main.open(modelDir);
  }
  let setup: Setup | null = null;
  if (options.sitesDir) {
    setup = new Setup(options.sitesDir, sites, (id, c) => {
      const site = new Site(c, useAi, (line) => log(`${id}: ${line}`));
      if (!site.knowledge.ready) void site.open(options.vectors ? modelDir : null).catch((e) => log(`${id}: ${e.message}`));
      else { site.knowledge.keepFresh(log); site.searchByMeaning(options.vectors ? modelDir : null); }
      return site;
    }, log);
    setup.aiStatus = () => [...PLATFORMS, { id: "local", name: "Your own model", paid: false }, { id: "paid", name: "Paid model", paid: true }].flatMap(({ id, name, paid }) => {
      const mine = (ai?.models ?? []).filter((m) => m.name.startsWith(`${id}:`)), days = mine.map((m) => budget!.today(m.name));
      if (!mine.length) return paid || id === "local" ? [] : [{ name, on: false }];
      return [{ name, on: true, paid, ready: mine.some((m) => budget!.available(m.name)), used: days.reduce((n, d) => n + d.used, 0), limit: days.reduce((n, d) => n + d.limit, 0) }];
    });
    if (!config) { shared = new Store(setup.dataDir); useAi(shared); }
    if (options.vectors) modelDir ??= setup.dataDir;
    setup.openSaved();
  }

  const files: Record<string, { body: Buffer; type: string; headers: Record<string, string> }> = {
    "/widget.js": { body: readFileSync(new URL("../widget/widget.js", import.meta.url)), type: "text/javascript", headers: { "cache-control": "public, max-age=300", "access-control-allow-origin": "*", "cross-origin-resource-policy": "cross-origin" } },
  };
  if (setup) {
    const headers = { "cache-control": "no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex" };
    files["/setup"] = { body: page("index.html"), type: "text/html", headers: { ...headers, "content-security-policy": `${CSP}frame-src 'self'; frame-ancestors 'none'` } };
    files["/setup/setup.js"] = { body: page("setup.js"), type: "text/javascript", headers };
    files["/setup/preview"] = { body: page("preview.html"), type: "text/html", headers: { ...headers, "content-security-policy": `${CSP}frame-ancestors 'self'` } };
    files["/setup/preview.js"] = { body: page("preview.js"), type: "text/javascript", headers };
  }

  const cleaning = setInterval(() => {
    for (const task of [() => budget?.cleanUp(), ...[...sites.values()].map((s) => () => s.cleanUp())]) try { task(); } catch (e) { log(`clean-up failed: ${(e as Error).message}`); }
  }, 10 * 60_000);

  void ai?.checkKeys().catch(() => {});

  let warned = false;
  const address = (req: IncomingMessage) => {
    if (req.headers["x-forwarded-for"] && !trustProxy && !warned) { warned = true; log("NOTE this agent is behind a proxy. Set TRUST_PROXY=1, or all visitors share one message limit."); }
    // The last entry is the one written by your own proxy; earlier ones can be typed in by the visitor.
    const forwarded = trustProxy ? String(req.headers["x-forwarded-for"] ?? "").split(",").at(-1)?.trim() : "";
    return forwarded || req.socket.remoteAddress || "unknown";
  };

  /** Which website a request belongs to. A page may only ever reach its own website's chat; the setup page may show any. */
  function siteOf(req: IncomingMessage, id: string | null): Site | undefined {
    const origin = req.headers.origin;
    // Browsers write these headers themselves; a page cannot fake them.
    const own = !origin || req.headers["sec-fetch-site"] === "same-origin" || origin.replace(/^https?:\/\//, "") === req.headers.host;
    if (id) { const site = sites.get(id); return site && (own || site.config.allowedOrigins.includes(origin!)) ? site : undefined; }
    if (origin) return [...sites.values()].find((s) => s.config.allowedOrigins.includes(origin));
    return main ?? (sites.size === 1 ? sites.values().next().value : undefined);
  }

  async function json(req: IncomingMessage): Promise<any> {
    try { return JSON.parse(await readBody(req)); } catch (e) { if (e instanceof TooLarge) throw e; throw new NotJson(); }
  }

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // Uptime monitors ask with HEAD: the same as GET, and Node leaves the body out by itself.
    const origin = req.headers.origin, method = req.method === "HEAD" ? "GET" : req.method ?? "GET";
    if (!URL.canParse(req.url ?? "/", "http://agent")) return send(res, 400, { error: "That is not a valid address." });
    const url = new URL(req.url ?? "/", "http://agent");
    const path = url.pathname.length > 1 ? url.pathname.replace(/\/$/, "") : url.pathname;
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("vary", "Origin");

    const file = files[path];
    if (file && method === "GET") { res.writeHead(200, { "content-type": `${file.type}; charset=utf-8`, ...file.headers }); return void res.end(file.body); }
    if (path === "/" && setup && method === "GET") { res.writeHead(302, { location: "/setup" }); return void res.end(); }
    if (path === "/health" && method === "GET") {
      // Enough for a monitor to raise an alarm. The reasons go to the server log, because they can name hosts and users.
      const all = [...sites.values()].map((s) => s.knowledge), states = all.flatMap((k) => k.states), ready = !all.length || all.some((k) => k.ready);
      return send(res, ready ? 200 : 503, { ready, websites: all.length, notReady: all.filter((k) => !k.ready).length, documents: all.reduce((n, k) => n + k.docs.length, 0), sources: states.length, sourcesFailing: states.filter((s) => s.error).length, complete: all.every((k) => k.complete), searchByMeaning: all.some((k) => k.vectors?.ready), ai: !ai?.enabled ? "off" : ai.available ? "on" : "resting" });
    }
    if (path.startsWith("/api/setup/") && setup) {
      // No cross-site headers are ever sent here, so only the setup page itself can use it.
      const password = String(req.headers.authorization ?? "").replace(/^Bearer /, "");
      const result = await setup.handle(method, path.slice("/api/setup/".length), password, method === "POST" || method === "PUT" ? await json(req) : null, address(req));
      if (!result.file) return send(res, result.status, result.data);
      res.writeHead(200, { "content-type": "application/zip", "content-disposition": `attachment; filename="${result.file.name}"`, "cache-control": "no-store" });
      return void res.end(result.file.body);
    }
    if (path === "/api/config" || path === "/api/chat") {
      const site = siteOf(req, url.searchParams.get("site"));
      if (origin && site) res.setHeader("access-control-allow-origin", origin);
      if (!site) return send(res, 403, { error: "This website has not been added to the agent." });
      if (path === "/api/config" && method === "GET") {
        const c = site.config;
        return send(res, 200, { siteName: c.siteName, about: c.about, accent: c.accent, suggestions: c.suggestions, questions: site.knowledge.ownQuestions(), maxCharacters: c.limits.maxCharacters, contact: c.contact });
      }
      if (path === "/api/chat" && method === "OPTIONS") {
        res.writeHead(204, { "access-control-allow-methods": "POST", "access-control-allow-headers": "content-type", "access-control-max-age": "600" });
        return void res.end();
      }
      if (path === "/api/chat" && method === "POST") { const { status, data } = await site.chat(await json(req), address(req)); return send(res, status, data); }
    }
    send(res, 404, { error: "Not found." });
  }

  const server = createServer((req, res) => void route(req, res).catch((e) => {
    if (e instanceof TooLarge) return send(res, 413, { error: "That message is too large." });
    if (e instanceof NotJson) return send(res, 400, { error: "The request is not valid JSON." });
    log(`request failed: ${(e as Error).stack}`);
    send(res, 500, { error: "Something went wrong on our side. Please try again." });
  }));
  server.requestTimeout = 15_000;

  await new Promise<void>((done, reject) => { server.once("error", reject); server.listen(port, () => done()); });
  return {
    server, sites, setup, get knowledge() { return (main ?? sites.values().next().value!).knowledge; },
    async close() { clearInterval(cleaning); server.closeAllConnections(); await new Promise((r) => server.close(r)); for (const s of sites.values()) s.close(); shared?.close(); },
  };
}

class TooLarge extends Error {}
class NotJson extends Error {}

async function readBody(req: IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > MAX_BODY) throw new TooLarge();
    parts.push(part);
  }
  return Buffer.concat(parts).toString("utf8");
}

function send(res: ServerResponse, status: number, data: unknown) {
  if (res.headersSent) return;
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(data));
}

function openInBrowser(url: string) {
  const [command, ...args] = process.platform === "darwin" ? ["open", url] : process.platform === "win32" ? ["rundll32", "url.dll,FileProtocolHandler", url] : ["xdg-open", url];
  spawn(command, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
}

if (import.meta.main) {
  const sitesDir = resolve(process.env.SITES_DIR ?? "sites"), wantsPage = process.argv.includes("--open");
  let port = Number(process.env.PORT) || 4000;
  const link = (key: string | null) => `http://localhost:${port}/setup${key ? `#${key}` : ""}`;
  try {
    // A settings file is optional: websites are normally added on the setup page.
    const config = process.env.AGENT_CONFIG || existsSync("agent.config.json") ? loadConfig() : null;
    port = config?.port ?? port;
    const team = teamFromEnv();
    const running = await start(config, team, { vectors: config?.vectors ?? process.env.VECTORS !== "0", sitesDir, port, trustProxy: config?.trustProxy || process.env.TRUST_PROXY === "1" });
    log(`agent on http://localhost:${port} for ${running.sites.size} websites. AI: ${team.answer.map((m) => m.name).join(", ") || "none (quoting the site directly)"}`);
    console.log(`\n  Add a website: ${link(running.setup!.generatedKey)}\n${running.setup!.generatedKey ? "  Keep this link private. It contains your setup password.\n" : ""}`);
    if (wantsPage) openInBrowser(link(running.setup!.generatedKey));
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => void running.close().then(() => process.exit(0)));
  } catch (e) {
    if ((e as any).code === "EADDRINUSE") {
      const already = await fetch(`http://localhost:${port}/setup`).then((r) => r.ok, () => false);
      if (wantsPage && already) {
        const key = process.env.SETUP_PASSWORD ? null : new Setup(sitesDir, new Map(), () => { throw new Error(); }, () => {}).generatedKey;
        console.log("The agent is already running. Opening its setup page.");
        openInBrowser(link(key));
        process.exit(0);
      }
      console.error("That port is already in use. Set PORT to a free one.");
      process.exit(1);
    }
    if (!(e instanceof ConfigError) && !/^(AI_MODELS:|To use a paid model)/.test((e as Error).message)) throw e;
    console.error((e as Error).message);
    process.exit(1);
  }
}
