// The setup page's service: add a website by its address, adjust it, see what visitors could not find, remove it.
// Every call needs the setup password. Nothing here is reachable from the chat.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ConfigError, parseConfig, type Config } from "./config.ts";
import { get } from "./connectors/http.ts";
import { discover, SetupError, siteId, toAddress } from "./discover.ts";
import { Knowledge } from "./knowledge.ts";
import { network } from "./limits.ts";
import { contentFile, type Site } from "./site.ts";
import { zip } from "./zip.ts";

const ID = /^[a-z0-9][a-z0-9-]{0,79}$/;
const MAX_SITES = 200;
interface Job { pages: number; site?: string; error?: string; done: boolean; at: number }
export interface Result { status: number; data?: unknown; file?: { name: string; body: Buffer } }
const ok = (data: unknown): Result => ({ status: 200, data });
const fail = (status: number, error: string): Result => ({ status, data: { error } });

export class Setup {
  readonly dir: string;
  readonly dataDir: string;
  /** Set when the password was made here, so that the start-up message can show a link with it. */
  readonly generatedKey: string | null = null;
  private keyHash: Buffer;
  /** Wrong passwords of the last minute, by address. */
  private wrong = new Map<string, number[]>();
  private jobs = new Map<string, Job>();
  private sites: Map<string, Site>;
  private open: (id: string, config: Config) => Site;
  private log: (line: string) => void;
  /** What the owner may know about the AI keys: whether they work, never the keys themselves. */
  aiStatus: () => unknown = () => [];

  constructor(dir: string, sites: Map<string, Site>, open: (id: string, config: Config) => Site, log: (line: string) => void) {
    this.dir = dir; this.dataDir = join(dir, ".data"); this.sites = sites; this.open = open; this.log = log;
    mkdirSync(this.dataDir, { recursive: true });
    let key = process.env.SETUP_PASSWORD ?? "";
    if (key && key.length < 12) throw new ConfigError("SETUP_PASSWORD is too short. Use at least 12 characters.");
    if (!key) {
      const file = join(this.dataDir, "setup-key");
      if (!existsSync(file)) writeFileSync(file, randomBytes(18).toString("base64url"), { mode: 0o600 });
      key = this.generatedKey = readFileSync(file, "utf8").trim();
    }
    this.keyHash = sha(key);
  }

  private file(id: string) { return join(this.dir, `${id}.json`); }
  private raw(id: string) { return JSON.parse(readFileSync(this.file(id), "utf8")); }
  private config(id: string, raw: any): Config {
    return { ...parseConfig(raw, this.dir, { secrets: false }), dataDir: join(this.dataDir, id) };
  }
  private save(id: string, raw: any) {
    writeFileSync(`${this.file(id)}.new`, JSON.stringify(raw, null, 2) + "\n");
    renameSync(`${this.file(id)}.new`, this.file(id));
  }

  /** The websites added earlier. One damaged file must not stop the others. */
  openSaved() {
    for (const name of readdirSync(this.dir).filter((f) => f.endsWith(".json")).sort()) {
      const id = name.slice(0, -5);
      if (!ID.test(id)) { this.log(`sites/${name} was skipped: use only small letters, digits and "-" in the name`); continue; }
      try { this.sites.set(id, this.open(id, this.config(id, this.raw(id)))); } catch (e) { this.log(`sites/${name} could not be used: ${(e as Error).message}`); }
    }
  }

  async handle(method: string, path: string, password: string, body: any, address = "unknown"): Promise<Result> {
    const from = network(address);
    for (const [who, times] of this.wrong) { const recent = times.filter((t) => t > Date.now() - 60_000); if (recent.length) this.wrong.set(who, recent); else this.wrong.delete(who); }
    const wrong = this.wrong.get(from) ?? [];
    // Checked before the password: otherwise a guesser could go on, and the right guess would still open the page.
    if (wrong.length >= 20) return fail(429, "Too many wrong passwords. Wait a minute and try again.");
    if (!timingSafeEqual(sha(password), this.keyHash)) {
      this.wrong.set(from, [...wrong, Date.now()]);
      return fail(401, "That is not the setup password.");
    }
    const [what, id = "", action = ""] = path.split("/");
    if (what === "sites" && !id && method === "GET") return ok({ sites: [...this.sites].map(([key, s]) => ({ id: key, siteName: s.config.siteName, siteUrl: s.config.siteUrl, editable: this.editable(key) })), ai: this.aiStatus() });
    if (what === "sites" && !id && method === "POST") return this.add(String(body?.address ?? "").slice(0, 500));
    if (what === "jobs" && method === "GET") { const job = this.jobs.get(id); return job ? ok(job) : fail(404, "That was interrupted. Please start again."); }
    if (what === "wordpress" && method === "POST") return this.plugin(body?.agent);
    if (what === "sites" && this.editable(id)) {
      const site = this.sites.get(id)!;
      if (!action && method === "GET") return ok(this.describe(id, site));
      if (!action && method === "PUT") return this.edit(id, site, body);
      if (!action && method === "DELETE") return this.remove(id, site);
      if (action === "read" && method === "POST") { void site.knowledge.refresh(this.log).catch((e) => this.log(String(e))); return { status: 202, data: {} }; } // may take minutes: the page looks at readAt
      if (action === "installed" && method === "POST") return this.installed(site, body?.agent);
    }
    return fail(404, "Not found.");
  }

  private editable(id: string) { return ID.test(id) && this.sites.has(id) && existsSync(this.file(id)); }

  private add(typed: string): Result {
    let address: string;
    try { address = toAddress(typed); } catch (e) { return fail(400, (e as Error).message); }
    const id = siteId(address);
    if (this.editable(id)) return ok({ site: id }); // already here: open it, and keep the owner's changes
    if (this.sites.size >= MAX_SITES) return fail(400, `This agent already serves ${MAX_SITES} websites.`);
    for (const [key, j] of this.jobs) if (j.done && j.at < Date.now() - 3_600_000) this.jobs.delete(key);
    if (this.jobs.get(id)?.done !== false) {
      const job: Job = { pages: 0, done: false, at: Date.now() };
      this.jobs.set(id, job);
      void discover(typed, (n) => { job.pages = n; }).then((found) => {
        if (!this.editable(found.id)) {
          const config = this.config(found.id, found.raw);
          mkdirSync(config.dataDir, { recursive: true });
          Knowledge.save(contentFile(config.dataDir), config, [{ loaded: found.loaded, loadedAt: Date.now() }]);
          this.save(found.id, found.raw);
          this.sites.set(found.id, this.open(found.id, config));
          this.log(`added ${config.siteUrl} with ${found.loaded.docs.length} documents`);
        }
        job.site = found.id;
      }).catch((e) => {
        job.error = e instanceof SetupError ? e.message : "Something went wrong while reading that website. Please try again.";
        this.log(`could not add ${address}: ${e instanceof SetupError ? e.message : (e as Error).stack}`);
      }).finally(() => { job.done = true; job.at = Date.now(); });
    }
    return { status: 202, data: { job: id } };
  }

  private describe(id: string, site: Site) {
    const { config, knowledge } = site, { docs, states } = knowledge, state = states[0];
    const notes: string[] = [];
    const onlyHome = !config.contact.email && !config.contact.phone && !config.contact.whatsapp && config.contact.url === config.siteUrl;
    if (onlyHome) notes.push("No email address or phone number was found on your website. Add one below, so that visitors can reach a person.");
    if (state?.error) notes.push("The last reading did not work, so the chat uses the previous copy.");
    const thin = state?.loaded?.notes.find((n) => /almost no text/.test(n));
    if (thin) notes.push(`${thin.match(/\d+ of \d+/)?.[0] ?? "Some"} pages have almost no text that can be read, so the chat cannot answer from them.`);
    if (state?.loaded?.notes.some((n) => /stopped at/.test(n))) notes.push("Your website is large. The first 500 pages were read.");
    if (state?.loaded?.notes.some((n) => /not compared/.test(n))) notes.push("Some product pages don't publish their price in a form that can be read, so the chat won't say which product is the cheapest.");
    const lost = state?.loaded?.notes.find((n) => /could not be opened/.test(n))?.match(/\d+/)?.[0];
    if (lost) notes.push(`${lost} pages could not be opened. They will be tried again.`);
    return {
      id, siteName: config.siteName, siteUrl: config.siteUrl, about: config.about, accent: config.accent, contact: onlyHome ? {} : config.contact, suggestions: config.suggestions,
      platform: this.raw(id).platform ?? "other", pages: docs.length, priced: docs.filter((d) => d.price != null).length, readAt: state?.loadedAt, notes, unanswered: site.store.unanswered(),
    };
  }

  private edit(id: string, site: Site, body: any): Result {
    const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
    const raw = this.raw(id), problems: string[] = [];
    const email = text(body?.email, 200), phone = text(body?.phone, 40), whatsapp = text(body?.whatsapp, 40);
    let url = text(body?.contactPage, 500);
    if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) problems.push("The email address is not complete.");
    if (phone && !/^[+\d][\d\s().-]{4,}$/.test(phone)) problems.push("The phone number has characters that don't belong there.");
    if (whatsapp && !/^\+?\d[\d\s().-]{7,}$/.test(whatsapp)) problems.push("The WhatsApp number needs its country code, such as +91 98765 43210.");
    if (url && !URL.canParse(url)) problems.push("The contact page is not a full address.");
    raw.siteName = text(body?.siteName, 60);
    if (!raw.siteName) problems.push("The name is empty.");
    raw.about = text(body?.about, 160) || raw.siteName;
    if (/^#[0-9a-f]{6}$/i.test(body?.accent)) raw.accent = body.accent;
    raw.suggestions = (Array.isArray(body?.suggestions) ? body.suggestions : []).map((s: unknown) => text(s, 100)).filter(Boolean).slice(0, 4);
    raw.contact = email || phone || whatsapp || url ? { ...(email && { email }), ...(phone && { phone }), ...(whatsapp && { whatsapp }), ...(url && { url }) } : { url: raw.siteUrl };
    if (problems.length) return fail(400, problems.join(" "));
    try { site.config = this.config(id, raw); } catch (e) { return fail(400, (e as Error).message); }
    this.save(id, raw);
    return ok(this.describe(id, site));
  }

  private remove(id: string, site: Site): Result {
    this.sites.delete(id);
    site.close();
    rmSync(this.file(id), { force: true });
    rmSync(join(this.dataDir, id), { recursive: true, force: true });
    return ok({});
  }

  private async installed(site: Site, agent: unknown): Promise<Result> {
    const address = agentAddress(agent);
    if (!address) return fail(400, "The agent's own address is missing.");
    try {
      const res = await get(site.config.siteUrl);
      return ok({ installed: res.status === 200 && res.body.includes(`${new URL(address).host}/widget.js`) });
    } catch { return fail(502, "Your website could not be opened just now. Try again in a minute."); }
  }

  private plugin(agent: unknown): Result {
    const address = agentAddress(agent);
    if (!address) return fail(400, "The agent's own address is missing.");
    const php = readFileSync(new URL("../integrations/wordpress/site-support-agent.php", import.meta.url), "utf8");
    return { status: 200, file: { name: "site-support-agent.zip", body: zip({ "site-support-agent/site-support-agent.php": php.replace("SITE_SUPPORT_AGENT_DEFAULT = ''", `SITE_SUPPORT_AGENT_DEFAULT = '${address}'`) }) } };
  }
}

const sha = (s: string) => createHash("sha256").update(s).digest();
/** The strict pattern also keeps quotes out of the PHP file. */
const agentAddress = (v: unknown) => (typeof v === "string" && /^https?:\/\/[\w.:[\]-]+$/.test(v) && URL.canParse(v) ? new URL(v).origin : null);
