// One shape for all content, whatever database or site it came from.
import { htmlToSections, htmlToText, looksLikeHtml, type Section } from "./html.ts";
import { holdsSecret, isPrivatePath } from "./public.ts";
import { parsePrice, sentences } from "./text.ts";

export interface Doc {
  title: string;
  url: string;
  kind: string;
  sections: Section[];
  price?: number | null;
  currency?: string;
  /** Where the page keeps its frequently asked questions, if it has such a part. */
  faq?: { heading: string; anchor?: string };
}
export interface Chunk { id: number; doc: number; title: string; heading: string; url: string; text: string }

/** How rows of one table / collection / list become documents. Text in {braces} is a column name. */
export interface Mapping {
  title: string;
  body: string[];
  url: string;
  kind?: string;
  /** Column holding a number, so "cheapest" and "under 5000" can be worked out exactly. */
  price?: string;
  currency?: string;
}

export type Row = Record<string, unknown>;
const HOLE = /\{([^{}?]+)(?:\?([^{}:]*):([^{}]*))?\}/g;

/** Some databases hand JSON columns over as text. */
const unpack = (v: any): any => { if (typeof v !== "string" || !/^\s*[[{]/.test(v)) return v; try { return JSON.parse(v); } catch { return v; } };
/** "amount/100" is a column holding cents. */
const DIVIDED = /^(.+)\/(10+)$/;

export function getPath(row: Row, path: string): unknown {
  if (path in row) return row[path];
  const [, column, by] = path.match(DIVIDED) ?? [];
  if (column) {
    const v = getPath(row, column), n = v == null || String(v).trim() === "" ? NaN : Number(String(v));
    return Number.isFinite(n) ? (n % Number(by) === 0 ? String(n / Number(by)) : (n / Number(by)).toFixed(2)) : undefined;
  }
  return path.split(".").reduce<any>((v, k) => (v == null ? undefined : unpack(v)?.[k]), row);
}

const INLINE = /^(text|span|link|mention|code|strong|em|inline.*)$/i;
/** Text from a block editor (Sanity, Strapi, Contentful, Payload, Slate, Editor.js ...). They differ in names, not in idea:
 *  nested nodes, with the words under "text" or "value". */
function nodesToText(v: any, depth = 0): string {
  if (v == null || depth > 60) return "";
  if (typeof v !== "object") return String(v);
  if (Array.isArray(v)) {
    if (v.every((x) => x === null || typeof x !== "object")) return joinList(v.map((x) => asText(x)).filter(Boolean));
    const inline = v.every((x) => x && typeof x === "object" && !Array.isArray(x) && (typeof (x.text ?? x.value) === "string" || x.children || x.content) && INLINE.test(String(x.type ?? x._type ?? x.nodeType ?? "text")) && x.heading === undefined && x.title === undefined);
    return v.map((x) => nodesToText(x, depth + 1)).filter((t) => (inline ? t : t.trim())).join(inline ? "" : "\n");
  }
  if (Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null) return asText(v);
  const first = (...keys: string[]) => keys.map((k) => v[k]).find((x) => x != null && x !== "" && !(typeof x === "object" && !Object.keys(x).length));
  const head = first("heading", "title", "label", "question"), body = first("text", "value", "children", "content", "root", "blocks", "sections", "items", "answer", "body", "html", "description", "data");
  if (head !== undefined || body !== undefined) return [head, body].filter((x) => x !== undefined).map((x) => nodesToText(x, depth + 1)).join("\n");
  if (v.type || v._type || v.nodeType) return ""; // an image, a line, a line break
  return Object.entries(v).filter(([k, x]) => x != null && !k.startsWith("_")).map(([k, x]) => `${k.replace(/_/g, " ")}: ${nodesToText(x, depth + 1)}`).join("\n");
}
/** "Email, chat" for single words, but sentences stay sentences. */
const joinList = (items: string[]) => items.reduce((out, x) => (out ? `${out}${/[.!?]$/.test(out) ? " " : ", "}${x}` : x), "");

const asText = (v: unknown): string => {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (Array.isArray(v) || (typeof v === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(v)))) return nodesToText(v).trim();
  if (typeof v === "string" && /^\s*(\{\s*"|\[\s*[{"])/.test(v) && typeof unpack(v) === "object") return nodesToText(unpack(v)).trim();
  return String(v).trim();
};
const YES = new Set(["true", "yes", "y", "t", "on", "instock", "available", "active", "enabled", "published"]);
const NO = new Set(["false", "no", "n", "f", "off", "outofstock", "soldout", "unavailable", "inactive", "disabled", "unpublished", ""]);
/** Yes, no, or null when the value is not one we recognise. Guessing here could tell a customer that something is in stock. */
export function yesOrNo(v: unknown): boolean | null {
  if (typeof v === "boolean") return v;
  if (v instanceof Uint8Array) return v.some((b) => b !== 0); // MySQL BIT columns
  const s = String(v ?? "").toLowerCase().replace(/[\s_-]+/g, "");
  if (/^\d+([.,]\d+)?$/.test(s) || typeof v === "number" || typeof v === "bigint") return Number(s.replace(",", ".")) > 0 && Number(v) >= 0;
  return YES.has(s) ? true : NO.has(s) ? false : null;
}

/** Columns used as yes/no whose value in this row could not be understood. */
export const unreadableFlags = (row: Row, m: Mapping): string[] =>
  m.body.flatMap((t) => [...t.matchAll(HOLE)].filter((x) => x[2] !== undefined && getPath(row, x[1].trim()) != null && yesOrNo(getPath(row, x[1].trim())) === null).map((x) => x[1].trim()));

/** Fills a template. Returns "" when a column it uses is empty: a missing price must never become "Price: ". */
export function fill(template: string, row: Row, encode = false): string {
  // A template that is just one column holds a finished address, which may already contain #, ? and %.
  if (encode && /^\{[^{}?]+\}$/.test(template.trim())) encode = false;
  let missing = false;
  const out = template.replace(HOLE, (_, col: string, yes?: string, no?: string) => {
    const value = getPath(row, col.trim());
    if (yes !== undefined) {
      const answer = value == null ? null : yesOrNo(value);
      if (answer === null) missing = true; // unknown is not the same as "no"
      return answer ? yes : (no ?? "");
    }
    const text = asText(value);
    if (!text) missing = true;
    // Whole paths ("/policies/returns") and full addresses are common in databases, so slashes stay as they are.
    return !encode || /^https?:\/\//.test(text) ? text : text.split("/").map(encodeURIComponent).join("/");
  });
  return missing ? "" : out;
}

/** Only the columns the owner named are ever read. */
export function columnsOf(m: Mapping): string[] {
  const all = [m.title, m.url, ...m.body, m.price ? `{${m.price}}` : ""].join(" ");
  return [...new Set([...all.matchAll(HOLE)].map((x) => x[1].trim().replace(DIVIDED, "$1")))];
}

export function rowToDoc(row: Row, m: Mapping, siteUrl: string): Doc | null {
  const title = htmlToText(fill(m.title, row)).replace(/\s+/g, " ").trim();
  const path = fill(m.url, row, true);
  const sections: Section[] = [];
  const lines: string[] = [];
  for (const template of m.body) {
    const value = fill(template, row);
    if (!value) continue;
    if (looksLikeHtml(value)) sections.push(...htmlToSections(value));
    else lines.push(value);
  }
  if (lines.length) sections.unshift({ heading: "", text: lines.join("\n") });
  if (!title || !path || !sections.length || !URL.canParse(path, siteUrl) || isPrivatePath(new URL(path, siteUrl).pathname)) return null;
  const doc: Doc = { title, url: new URL(path, siteUrl).href, kind: m.kind ?? "page", sections };
  if (m.price) { doc.price = parsePrice(getPath(row, m.price)); doc.currency = m.currency ?? ""; }
  return doc;
}

const MAX_CHUNK = 900;

export function toChunks(docs: Doc[]): Chunk[] {
  const chunks: Chunk[] = [];
  const seen = new Set<string>();
  docs.forEach((d, doc) => {
    for (const s of d.sections) {
      let part = "";
      const push = () => {
        const text = part.trim();
        part = "";
        // The same block repeated across pages (banners, shared footers) or loaded twice is kept once.
        // Two products with the same size table each keep their own.
        const key = `${d.kind === "page" ? "" : d.title}\n${s.heading || d.title}\n${text}`.toLowerCase();
        if (!text || seen.has(key)) return;
        seen.add(key);
        const url = s.anchor ? `${d.url.split("#")[0]}#${encodeURIComponent(s.anchor)}` : d.url;
        chunks.push({ id: chunks.length, doc, title: d.title, heading: s.heading === d.title ? "" : s.heading, url, text });
      };
      for (const line of s.text.split("\n")) {
        if (holdsSecret(line)) continue;
        for (const piece of line.length > MAX_CHUNK ? sentences(line) : [line]) {
          if (part.length + piece.length > MAX_CHUNK) push();
          part += (part ? (piece === line ? "\n" : " ") : "") + piece.slice(0, 4000);
        }
      }
      push();
    }
  });
  return chunks;
}
