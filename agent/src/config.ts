// Reads and checks the configuration file. Every mistake is reported in words the site owner can act on.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { columnsOf, type Mapping } from "./documents.ts";
import { looksPrivate } from "./public.ts";

type Where = Record<string, string | number | boolean | null>;
/** `public: true`: the owner has checked that everyone may see this table, although its name suggests otherwise. */
interface Table extends Mapping { table: string; where?: Where; public?: boolean }
interface MongoCollection extends Mapping { collection: string; where?: Where; public?: boolean }

export type Source =
  | { type: "postgres" | "mysql"; connection: string; collections: Table[] }
  | { type: "sqlite"; file: string; collections: Table[] }
  | { type: "mongodb"; connection: string; database: string; collections: MongoCollection[] }
  | { type: "vector"; engine: "qdrant" | "chroma" | "weaviate" | "pinecone"; url: string; apiKey?: string; /** Chroma only. */ tenant?: string; database?: string; collections: MongoCollection[] }
  | ({ type: "json"; from: string; list?: string; headers?: Record<string, string>; paging?: { offset: string; limit: string; size: number }; where?: Where } & Mapping)
  | { type: "wordpress"; url: string; postTypes?: string[]; products?: boolean; /** What visitors call your products, such as "lamp". */ kind?: string }
  | { type: "website"; start: string; maxPages?: number; exclude?: string[]; ignoreRobots?: boolean; kind?: string };

export interface Config {
  siteName: string;
  siteUrl: string;
  /** Finishes the sentence "I can only help with questions about ...". */
  about: string;
  contact: { email?: string; phone?: string; /** Number with country code. */ whatsapp?: string; url?: string };
  allowedOrigins: string[];
  sources: Source[];
  suggestions: string[];
  synonyms: string[][];
  refreshMinutes: number;
  limits: { perVisitorPerHour: number; perAddressPerHour: number; aiPerDay: number; aiPerAddressPerDay: number; maxCharacters: number };
  /** Set only when a proxy you control sets X-Forwarded-For. Otherwise visitors could fake their address. */
  trustProxy: boolean;
  accent: string;
  /** Search by meaning with a small model on this server. Needs about 140 MB on disk and 500 MB of memory in total. */
  vectors: boolean;
  dataDir: string;
  port: number;
}

export class ConfigError extends Error {}

export function loadConfig(path = process.env.AGENT_CONFIG ?? "agent.config.json"): Config {
  const file = resolve(path);
  let raw: any;
  try { raw = JSON.parse(readFileSync(file, "utf8")); }
  catch (e) { throw new ConfigError(`Could not read ${file}: ${(e as Error).message}\nSet AGENT_CONFIG to your configuration file. Working samples are in the examples folder.`); }
  return parseConfig(raw, dirname(file));
}

/** `secrets: false` is for settings that came from a web page or a form: "env:NAME" in them must stay plain text, or a website
 *  could call itself "env:GEMINI_API_KEY" and have the key shown to every visitor. */
export function parseConfig(raw: any, baseDir: string, { secrets = true } = {}): Config {
  const problems: string[] = [];
  const need = (ok: unknown, message: string) => { if (!ok) problems.push(message); };
  raw = secrets ? withSecrets(raw, problems) : structuredClone(raw);

  need(raw.siteName, "siteName is missing.");
  need(isHttp(raw.siteUrl), "siteUrl must be a full address such as https://example.com.");
  const contact = raw.contact ?? {};
  need(contact.email || contact.phone || contact.whatsapp || contact.url, "contact needs at least one of email, phone, whatsapp or url. The agent offers it whenever it does not know an answer.");
  if (contact.url) need(isHttp(contact.url), "contact.url must be a full address.");
  need(Array.isArray(raw.sources) && raw.sources.length, "sources is empty. Add at least one.");
  for (const o of raw.allowedOrigins ?? []) need(isHttp(o) && new URL(o).origin === o, `allowedOrigins: "${o}" must be an origin only, such as https://example.com with no path or final slash.`);

  (raw.sources ?? []).forEach((s: any, i: number) => {
    const at = `sources[${i}] (${s.type})`;
    const mapping = (m: any, where: string) => {
      need(typeof m.title === "string", `${where}: title is missing, for example "{question}".`);
      need(Array.isArray(m.body) && m.body.length, `${where}: body must be a list, for example ["{answer}"].`);
      need(typeof m.url === "string", `${where}: url is missing, for example "/faq#{slug}". Every answer links to its source.`);
    };
    switch (s.type) {
      case "postgres": case "mysql": need(s.connection, `${at}: connection is missing.`); break;
      case "sqlite": need(s.file, `${at}: file is missing.`); if (s.file) s.file = resolve(baseDir, s.file); break;
      case "mongodb": need(s.connection && s.database, `${at}: connection and database are both needed.`); break;
      case "vector":
        need(["qdrant", "chroma", "weaviate", "pinecone"].includes(s.engine), `${at}: engine must be qdrant, chroma, weaviate or pinecone. For pgvector and Supabase use postgres, for MongoDB Atlas use mongodb.`);
        need(isHttp(s.url), `${at}: url must be the full address of the database.`);
        break;
      case "json":
        need(s.from, `${at}: from is missing (a file or an address).`);
        if (s.from && !isHttp(s.from)) s.from = resolve(baseDir, s.from);
        mapping(s, at);
        break;
      case "wordpress": need(isHttp(s.url), `${at}: url must be a full address.`); break;
      case "website": need(isHttp(s.start), `${at}: start must be a full address.`); break;
      default: problems.push(`sources[${i}]: unknown type "${s.type}". Use postgres, mysql, sqlite, mongodb, vector, json, wordpress or website.`);
    }
    if (["postgres", "mysql", "sqlite", "mongodb", "vector"].includes(s.type)) {
      need(Array.isArray(s.collections) && s.collections.length, `${at}: collections is empty.`);
      (s.collections ?? []).forEach((c: any, j: number) => {
        const where = `${at}.collections[${j}]`;
        need(["mongodb", "vector"].includes(s.type) ? c.collection : c.table, `${where}: ${["mongodb", "vector"].includes(s.type) ? "collection" : "table"} is missing.`);
        mapping(c, where);
        const readable = typeof c.title === "string" && typeof c.url === "string" && Array.isArray(c.body);
        const why = readable && c.public !== true && looksPrivate(String(c.table ?? c.collection), columnsOf(c));
        need(!why, `${where}: ${why}. The chat shows everything it reads to everyone. Leave it out, or add "public": true if visitors may really see it.`);
        for (const [k, v] of Object.entries(c.where ?? {})) need(v === null || typeof v !== "object", `${where}.where.${k}: use a plain value. For anything more complex, create a database view.`);
      });
    }
  });
  if (problems.length) throw new ConfigError("The configuration needs attention:\n- " + problems.join("\n- "));

  const positive = (v: unknown, fallback: number) => (typeof v === "number" && v > 0 ? v : fallback);
  return {
    siteName: raw.siteName,
    siteUrl: raw.siteUrl,
    about: raw.about ?? raw.siteName,
    contact,
    allowedOrigins: raw.allowedOrigins ?? [new URL(raw.siteUrl).origin],
    sources: raw.sources,
    suggestions: (raw.suggestions ?? []).slice(0, 4),
    synonyms: raw.synonyms ?? [],
    refreshMinutes: positive(raw.refreshMinutes, 15),
    limits: {
      perVisitorPerHour: positive(raw.limits?.perVisitorPerHour, 20),
      perAddressPerHour: positive(raw.limits?.perAddressPerHour, 60),
      aiPerDay: positive(raw.limits?.aiPerDay, 500),
      aiPerAddressPerDay: positive(raw.limits?.aiPerAddressPerDay, 60),
      maxCharacters: positive(raw.limits?.maxCharacters, 500),
    },
    trustProxy: raw.trustProxy === true,
    accent: /^#[0-9a-f]{6}$/i.test(raw.accent ?? "") ? raw.accent : "#1f4b43",
    vectors: raw.vectors !== false,
    dataDir: resolve(baseDir, raw.dataDir ?? ".data"),
    port: Number(process.env.PORT) || positive(raw.port, 4000),
  };
}

const isHttp = (v: unknown) => typeof v === "string" && /^https?:\/\//.test(v) && URL.canParse(v);

/** "env:DATABASE_URL" is replaced by that environment variable, so passwords never sit in the configuration file. */
function withSecrets(value: any, problems: string[]): any {
  if (typeof value === "string") {
    const name = value.match(/^env:(\w+)$/)?.[1];
    if (!name) return value;
    if (!process.env[name]) problems.push(`The environment variable ${name} is not set.`);
    return process.env[name] ?? "";
  }
  if (Array.isArray(value)) return value.map((v) => withSecrets(v, problems));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withSecrets(v, problems)]));
  return value;
}
