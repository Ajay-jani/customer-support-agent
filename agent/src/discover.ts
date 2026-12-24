// "Paste your website address": reads a website and works out every setting that a person would otherwise have to type.
// No AI is used, so setting up a website costs nothing and always gives the same result.
import { Parser } from "htmlparser2";
import { AiChain } from "./ai.ts";
import { answer } from "./answer.ts";
import { parseConfig, type Source } from "./config.ts";
import { get, getJson } from "./connectors/http.ts";
import type { Loaded } from "./connectors/index.ts";
import { loadWebsite } from "./connectors/website.ts";
import { loadWordPress } from "./connectors/wordpress.ts";
import { Knowledge } from "./knowledge.ts";

/** A problem the site owner can understand and act on. */
export class SetupError extends Error {}

export type Platform = "wordpress" | "shopify" | "webflow" | "wix" | "squarespace" | "nextjs" | "other";
export interface Discovered { id: string; raw: Record<string, any>; loaded: Loaded }

const MAX_PAGES = 500;
/** A whole website is heavier to read than a database table, so it is read four times a day and whenever the owner asks. */
const REFRESH_MINUTES = 360;

/** What visitors usually ask about: how to notice it on the site, how to say it, and a question to offer. */
const TOPICS: [RegExp, string, string][] = [
  [/\b(deliver|shipping|dispatch)/i, "delivery", "Do you deliver?"],
  [/\b(returns?|refunds?|exchanges?)\b/i, "returns", "How do I return something?"],
  [/\b(pricing|prices?|plans?|fees?)\b/i, "prices", "What does it cost?"],
  [/\b(opening|business|visiting) (hours|times)\b|\bopen(ing)? (hours|times)\b/i, "opening times", "When are you open?"],
  [/\b(booking|reservations?|appointments?)\b/i, "bookings", "How do I book?"],
  [/\bservices?\b/i, "services", "What services do you offer?"],
  [/\b(warranty|guarantee|repairs?)\b/i, "warranty and repairs", "Is there a warranty?"],
];

export const siteId = (url: string) => new URL(url).host.toLowerCase().replace(/^www\./, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);

export function toAddress(typed: string): string {
  const text = typed.trim(), local = /^(https?:\/\/)?(localhost|127\.0\.0\.1)([:/]|$)/i.test(text);
  const full = /^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `${local ? "http" : "https"}://${text}`;
  if (!text || /\s/.test(text) || !URL.canParse(full)) throw new SetupError("That doesn't look like a website address. Try something like www.myshop.com.");
  const url = new URL(full);
  if (!/^https?:$/.test(url.protocol) || url.username || (!url.hostname.includes(".") && url.hostname !== "localhost")) throw new SetupError("That doesn't look like a website address. Try something like www.myshop.com.");
  return url.href;
}

export async function discover(typed: string, onProgress: (pages: number) => void = () => {}): Promise<Discovered> {
  const home = await openHome(toAddress(typed), !/^https?:/i.test(typed.trim()));
  const origin = new URL(home.url).origin, facts = readHome(home.body, home.url);
  const { source, loaded } = await bestSource(home.url, origin, onProgress);
  nameProducts(source, loaded);
  const text = loaded.docs.reduce((n, d) => n + d.sections.reduce((m, s) => m + s.text.length, 0), 0);
  if (text < 300) throw new SetupError("Your website opened, but there is almost no text to read on it. Its pages are probably drawn by JavaScript. The chat can still work, but your developer needs to connect its database: see the README.");

  const contact = await findContact(facts, origin);
  const siteName = plain(facts.siteName || nameFromTitle(facts.title, origin)).slice(0, 60);
  const products = loaded.docs.filter((d) => d.price != null).length;
  // A shop answers "delivery" somewhere on a help page. On other sites a heading that mentions a price is not yet a topic.
  const topics = TOPICS.filter(([re, name]) => !(products && name === "prices") && loaded.docs.some((d) => re.test(d.title) || (products > 0 && d.sections.some((s) => re.test(s.heading)))));
  const place = new Map(facts.links.map((l, i) => [l.replace(/[/#]+$/, ""), i]).reverse() as [string, number][]), order = (url: string) => place.get(url.split("#")[0].replace(/\/$/, "")) ?? 9999;
  // The site's own main pages, such as "Rooms" and "Dining", say what else visitors can ask about.
  const main = loaded.docs.filter((d) => d.price === undefined && /^\/[^/]+\/?$/.test(new URL(d.url).pathname) && /^\p{L}+( \p{L}+){0,2}$/u.test(d.title) && d.title.toLowerCase() !== siteName.toLowerCase()
    && !/\b(about|contact|home|welcome|privacy|terms|cookies?|legal|imprint|blog|news|login|search|help|faqs?|policy)\b/i.test(d.title) && !TOPICS.some(([re]) => re.test(d.title))).sort((a, b) => order(a.url) - order(b.url)).map((d) => d.title.split(" ").map((w) => (/^\p{Lu}{2}/u.test(w) ? w : w.toLowerCase())).join(" "));
  const subjects = [...new Set([...(products ? ["our products"] : []), ...topics.map(([, name]) => name), ...(products ? [] : main.slice(0, Math.max(0, 3 - topics.length)))])].slice(0, 4);
  const raw: Record<string, any> = {
    siteName, siteUrl: origin, contact, platform: platformOf(home.body, source.type),
    about: subjects.length > 1 ? `${subjects.slice(0, -1).join(", ")} and ${subjects.at(-1)}` : subjects[0] ?? siteName,
    allowedOrigins: bothOrigins(origin), accent: await findColour(facts, origin), refreshMinutes: REFRESH_MINUTES, sources: [source],
  };
  raw.suggestions = await suggestions(raw, loaded, topics);
  return { id: siteId(origin), raw, loaded };
}

/** Visitors ask for "your cheapest lamp", not "your cheapest product". Shops say what they sell in the address: /lamps/arc.
 *  Used only when every product agrees, because a price comparison must cover all of them. */
function nameProducts(source: Extract<Source, { type: "website" | "wordpress" }>, loaded: Loaded) {
  const products = loaded.docs.filter((d) => d.price !== undefined);
  const words = new Set(products.map((d) => new URL(d.url).pathname.split("/").filter(Boolean).at(-2)?.toLowerCase() ?? ""));
  const word = [...words][0];
  if (products.length < 2 || words.size !== 1 || !/^[a-z]{3,20}$/.test(word) || /^(products?|items?|shop|store|collections?|catalog(ue)?|all|en|produkte?)$/.test(word)) return;
  source.kind = `product ${word}`;
  for (const d of products) d.kind = `${d.kind} ${word}`;
}

/** Owners say "myshop.com" when the site lives at www.myshop.com, and visitors use both. */
function bothOrigins(origin: string): string[] {
  const u = new URL(origin);
  if (!u.hostname.includes(".") || /^[\d.]+$/.test(u.hostname)) return [origin];
  const other = new URL(origin);
  other.hostname = u.hostname.startsWith("www.") ? u.hostname.slice(4) : `www.${u.hostname}`;
  return [origin, other.origin];
}

async function openHome(address: string, guessed: boolean) {
  const open = async (url: string) => {
    const res = await get(url);
    if (res.status === 401 || res.status === 403 || res.status === 429) throw new SetupError(`Your website refused to be read (code ${res.status}). It probably has a password or a protection service such as Cloudflare. Ask whoever looks after it to allow "site-support-agent".`);
    if (res.status !== 200) throw new SetupError(`Your website answered with an error (code ${res.status}). Check that the address opens in your browser.`);
    if (!/html/i.test(res.type)) throw new SetupError("That address is a file, not a web page. Use the address of your home page.");
    return res;
  };
  try { return await open(address); }
  catch (e) {
    if (e instanceof SetupError) throw e;
    if (guessed && address.startsWith("https:")) try { return await open(address.replace(/^https:/, "http:")); } catch (again) { if (again instanceof SetupError) throw again; }
    const code = (e as any).cause?.code ?? (e as any).name;
    throw new SetupError(code === "ENOTFOUND" ? "There is no website at that address. Check the spelling." : code === "TimeoutError" ? "Your website took too long to answer. Try again in a minute." : "That website could not be opened. Check that the address opens in your browser.");
  }
}

/** WordPress offers its content directly, with exact prices. But themes and page builders often keep text elsewhere, so it is
 *  used only when it holds about as much as the pages that visitors really see. */
async function bestSource(start: string, origin: string, onProgress: (pages: number) => void) {
  const site: Extract<Source, { type: "website" }> = { type: "website", start, maxPages: MAX_PAGES };
  const wordpress = async () => {
    const names: unknown = await getJson(`${origin}/wp-json/`).catch(() => getJson(`${origin}/?rest_route=/`)).then((r) => r.data?.namespaces, () => null);
    if (!Array.isArray(names) || !names.includes("wp/v2")) return null;
    const source: Extract<Source, { type: "wordpress" }> = { type: "wordpress", url: origin, products: names.includes("wc/store/v1") };
    return { source, loaded: await loadWordPress(source) };
  };
  const [api, pages] = await Promise.allSettled([wordpress(), loadWebsite(site, onProgress)]);
  const a = api.status === "fulfilled" && api.value?.loaded.docs.length ? api.value : null;
  const b = pages.status === "fulfilled" ? { source: site, loaded: pages.value } : null;
  if (!a && !b) throw new SetupError("Your home page opened, but no page could be read. The website may tell robots to stay away (robots.txt or \"noindex\"), or need a login.");
  if (a && (!b || distinctText(a.loaded) >= 0.8 * distinctText(b.loaded))) return a;
  return b!;
}
const distinctText = (l: Loaded) => [...new Set(l.docs.flatMap((d) => d.sections.flatMap((s) => s.text.split("\n"))))].reduce((n, x) => n + x.length, 0);

interface Facts { title: string; siteName: string; theme: string; links: string[]; sheets: string[]; css: string }

function readHome(html: string, base: string): Facts {
  const f: Facts = { title: "", siteName: "", theme: "", links: [], sheets: [], css: "" };
  let inside = "", ld = "";
  const resolve = (href: string) => (URL.canParse(href, base) ? new URL(href, base).href : "");
  const parser = new Parser({
    onopentag(name, a) {
      if (name === "meta" && a.property === "og:site_name") f.siteName ||= a.content ?? "";
      if (name === "meta" && a.name?.toLowerCase() === "theme-color") f.theme ||= a.content ?? "";
      if (name === "a" && a.href) f.links.push(resolve(a.href));
      if (name === "link" && /stylesheet/i.test(a.rel ?? "") && a.href) f.sheets.push(resolve(a.href));
      inside = name === "title" && !f.title ? "title" : name === "style" ? "style" : name === "script" && /ld\+json/i.test(a.type ?? "") ? "ld" : "";
    },
    ontext(t) { if (inside === "title") f.title += t; else if (inside === "style") f.css += t; else if (inside === "ld") ld += t; },
    onclosetag(name) {
      if (name === "script" && ld) {
        try {
          for (const node of [JSON.parse(ld)].flat().flatMap((n: any) => n?.["@graph"] ?? n)) {
            const type = [node?.["@type"]].flat().join(" ");
            if (/WebSite|Organization|LocalBusiness|Store|Restaurant/.test(type) && typeof node.name === "string") f.siteName ||= node.name;
            for (const [key, scheme] of [["email", "mailto:"], ["telephone", "tel:"]]) if (typeof node?.[key] === "string") f.links.push(scheme + node[key].replace(/^mailto:/i, ""));
          }
        } catch { /* broken structured data is common */ }
        ld = "";
      }
      inside = "";
    },
  }, { decodeEntities: true });
  parser.write(html); parser.end();
  return f;
}

const plain = (s: string) => s.replace(/\s+/g, " ").trim();
/** "Welcome | Saltmarsh House": the part that is also in the address, or else the last part. */
export function nameFromTitle(title: string, origin: string): string {
  const host = new URL(origin).hostname.replace(/^www\./, ""), squash = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const parts = title.split(/\s+[|–—·:-]\s+|\s*[|]\s*|:\s+/).map(plain).filter(Boolean);
  return parts.find((p) => squash(p).length > 2 && squash(host).includes(squash(p))) ?? (parts.length > 1 ? parts.filter((p) => !/^(home|welcome|home ?page)$/i.test(p)).sort((a, b) => a.length - b.length)[0] : parts[0]) ?? host;
}

/** Many sites write the address as plain text instead of a link. */
const written = (html: string) => [...html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ").matchAll(/[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{2,63}){1,4}/g)].map((m) => `mailto:${m[0]}`);

async function findContact(facts: Facts, origin: string) {
  const page = facts.links.find((l) => l.startsWith(origin) && /\/[^/]*(contact|kontakt|contacto|get-in-touch)[^/]*\/?$/i.test(new URL(l).pathname));
  const more = page ? await get(page).then((r) => (r.status === 200 ? [...readHome(r.body, r.url).links, ...written(r.body)] : []), () => []) : [];
  const links = [...facts.links, ...more], own = new URL(origin).hostname.replace(/^www\./, "");
  const decode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
  const emails = links.filter((l) => /^mailto:/i.test(l)).map((l) => decode(l.slice(7).split("?")[0]).trim()).filter((e) => /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(e));
  const phone = links.filter((l) => /^tel:/i.test(l)).map((l) => decode(l.slice(4)).trim()).find((p) => /^[+\d][\d\s().-]{5,24}$/.test(p));
  const email = emails.find((e) => e.toLowerCase().endsWith(own)) ?? emails[0];
  const whatsapp = links.map((l) => l.match(/^https?:\/\/(?:wa\.me\/|(?:api|web)\.whatsapp\.com\/send\/?\?(?:.*&)?phone=)\+?(\d{8,15})/)?.[1]).find(Boolean);
  return { ...(email && { email }), ...(phone && { phone }), ...(whatsapp && { whatsapp: `+${whatsapp}` }), ...((page || (!email && !phone)) && { url: page ?? origin }) };
}

/** The brand colour: what the site declares, else its buttons, else the strongest colour it uses most. */
async function findColour(facts: Facts, origin: string): Promise<string | undefined> {
  const sheets = await Promise.all(facts.sheets.filter(Boolean).slice(0, 4).map((u) => get(u, {}, 2_000_000).then((r) => (r.status === 200 ? r.body : ""), () => "")));
  // WordPress prints a palette of colours that the site may never use. Names such as var(--amber) become their colour.
  const raw = [facts.css, ...sheets].join("\n").replace(/--wp--preset[\w-]*:[^;}]*[;}]?/g, ""), names = new Map<string, string>();
  for (const [, name, value] of raw.matchAll(/(--[\w-]+)\s*:\s*([^;}]+)/g)) if (!names.has(name)) names.set(name, value.trim());
  const css = raw.replace(/var\(\s*(--[\w-]+)\s*(?:,[^()]*)?\)/g, (all, name) => names.get(name) ?? all);
  const COLOUR = "(#[0-9a-f]{6}\\b|#[0-9a-f]{3}\\b|rgb\\([^)]*\\))";
  const all = (re: string) => [...css.matchAll(new RegExp(re, "gi"))].map((m) => toHex(m[1])).filter((c): c is string => !!c && isStrong(c));
  const often = (list: string[]) => { const n = new Map<string, number>(); for (const c of list) n.set(c, (n.get(c) ?? 0) + 1); return [...n].sort((a, b) => b[1] - a[1])[0]?.[0]; };
  const theme = toHex(facts.theme.trim());
  return (theme && isStrong(theme) ? theme : undefined) ?? all(`--[\\w-]*(?:primary|accent|brand)[\\w-]*\\s*:\\s*${COLOUR}`)[0]
    ?? often(all(`(?:button|btn|cta)[^{}]*\\{[^}]*background(?:-color)?\\s*:\\s*${COLOUR}`)) ?? often(all(COLOUR));
}
function toHex(v: string): string | null {
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(v)) return "#" + [...v.slice(1).toLowerCase()].map((c) => c + c).join("");
  const n = v.match(/^rgb\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*\)$/i)?.slice(1).map(Number);
  return n?.every((x) => x < 256) ? "#" + n.map((x) => x.toString(16).padStart(2, "0")).join("") : null;
}
/** Not white, black or grey, which say nothing about the brand. */
function isStrong(hex: string): boolean {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)), max = Math.max(...c), min = Math.min(...c);
  return max - min > 40 && (max + min) / 510 > 0.1 && (max + min) / 510 < 0.8;
}

/** Only questions the agent has just been seen to answer from the right page are offered to visitors. */
async function suggestions(raw: Record<string, any>, loaded: Loaded, topics: typeof TOPICS): Promise<string[]> {
  const config = parseConfig(raw, ".", { secrets: false }), knowledge = new Knowledge(config), noAi = new AiChain([]);
  knowledge.use([loaded]);
  const priced = loaded.docs.find((d) => d.price != null && d.title.length < 40);
  // The home page and the help page hold the questions that matter most; on other pages "it" can be anything.
  const central = (d: { url: string; title: string }) => (new URL(d.url).pathname === "/" || /faq|help|question/i.test(d.url + d.title) || d.title.endsWith("?") ? 0 : 1);
  const own = [...new Set([...loaded.docs].sort((a, b) => central(a) - central(b)).flatMap((d) => [d.title, ...d.sections.map((s) => s.heading)]).map(plain).filter((q) => /^[^.!?]{10,60}\?$/.test(q) && !/\b(it|its|this|that|they|them|these)\b/i.test(q)))];
  if (priced) { const common = (q: string) => (TOPICS.some(([re]) => re.test(q)) ? 0 : 1); own.sort((a, b) => common(a) - common(b)); }
  const candidates: [string, RegExp | null][] = [...own.slice(0, 12).map((q): [string, null] => [q, null]), ...(priced ? [[`How much is the ${priced.title}?`, null] as [string, null]] : []), ...topics.map(([re, , q]): [string, RegExp] => [q, re])];
  const good: string[] = [];
  for (const [q, about] of candidates) {
    if (good.length === 3) break;
    const reply = await answer(q, [], knowledge, config, noAi);
    if (reply.kind === "answer" && reply.sources.length && (!about || about.test(reply.sources[0].title) || about.test(reply.text))) good.push(q);
  }
  return good;
}

function platformOf(html: string, source: string): Platform {
  if (source === "wordpress" || /\/wp-(content|includes)\//.test(html)) return "wordpress";
  if (/cdn\.shopify\.com|Shopify\.theme/.test(html)) return "shopify";
  if (/data-wf-(site|page)/.test(html)) return "webflow";
  if (/static\.wixstatic\.com|wix\.com website/i.test(html)) return "wix";
  if (/static1?\.squarespace\.com/.test(html)) return "squarespace";
  return /\/_next\/static\//.test(html) ? "nextjs" : "other";
}
