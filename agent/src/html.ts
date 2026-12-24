// HTML -> headed sections of plain text. Streaming, so a hostile or deeply nested page cannot exhaust the stack.
import { Parser } from "htmlparser2";
import { parsePrice, plain } from "./text.ts";

export interface Section { heading: string; anchor?: string; text: string }
/** "data": from the part of the page written for search engines. */
type ParsedSection = Section & { data?: true };
export interface Page {
  title: string;
  description: string;
  canonical?: string;
  noindex: boolean;
  sections: ParsedSection[];
  links: string[];
  /** The part of the page with frequently asked questions. */
  faq?: { heading: string; anchor?: string };
  /** A page whose main purpose is typing a password. */
  login: boolean;
  products: { name: string; price: number | null; currency: string; text: string }[];
}

const SKIP = new Set(["script", "style", "noscript", "svg", "template", "iframe", "nav", "select", "textarea", "canvas", "video", "audio"]);
const BLOCK = new Set("address article aside blockquote br dd div dl dt figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr li main ol p pre section table tr ul summary details button label".split(" "));
const MAX_DEPTH = 1000;
class TooDeep extends Error {}
const HEADING = /^(h[1-6]|summary|dt)$/;
const FAQ_HEADING = /^(our |the )?(faqs?|frequently asked questions|common questions|popular questions|questions( (and|&) answers)?|q ?& ?a)[.:?]?$/i;

export function parsePage(html: string): Page {
  const page: Page = { title: "", description: "", noindex: false, sections: [], links: [], products: [], login: false };
  const hasMain = /<main[\s>]|role=["']main["']/i.test(html);
  let skip = 0, inMain = hasMain ? 0 : 1, inTitle = false, jsonLd: string | null = null;
  let heading = "", headingAnchor: string | undefined, headingTag = "", anchor: string | undefined, body = "", password = false;
  // One entry per open tag, so that a closing tag undoes exactly what its opening tag did.
  const stack: { name: string; skipped: boolean; main: boolean; heading: boolean }[] = [];
  const used = () => skip === 0 && inMain > 0;

  const flush = () => {
    const text = tidy(body);
    if (text) page.sections.push({ heading: tidy(heading).replace(/\n/g, " "), anchor: headingAnchor, text });
    body = "";
  };

  const parser = new Parser({
    onopentag(name, attrs) {
      const isMain = hasMain && (name === "main" || attrs.role === "main");
      // Text no visitor can see must not be quoted to one. Closed accordions use the hidden attribute instead and are kept.
      const skipped = SKIP.has(name) || /(display:\s*none|visibility:\s*hidden)/i.test(attrs.style ?? "") || (!hasMain && name === "footer");
      // An accordion's button is the question; the panel after it is the answer.
      const isHeading = used() && !headingTag && (HEADING.test(name) || (name === "button" && "aria-expanded" in attrs));
      if (stack.length > MAX_DEPTH) throw new TooDeep();
      stack.push({ name, skipped, main: isMain, heading: isHeading });
      if (skipped) skip++;
      if (isMain) inMain++;
      if (name === "script" && /ld\+json/i.test(attrs.type ?? "")) jsonLd = "";
      if (name === "title" && !page.title) inTitle = true;
      if (name === "meta" && attrs.name?.toLowerCase() === "description") page.description = attrs.content ?? "";
      if (name === "meta" && attrs.name?.toLowerCase() === "robots" && /noindex/i.test(attrs.content ?? "")) page.noindex = true;
      if (name === "link" && attrs.rel === "canonical") page.canonical = attrs.href;
      if (name === "a" && attrs.href) page.links.push(attrs.href);
      if (!used()) return;
      if (name === "input" && attrs.type?.toLowerCase() === "password") password = true;
      if (attrs.id) anchor = attrs.id;
      if (isHeading) {
        flush();
        heading = "";
        headingTag = name;
        headingAnchor = attrs.id ?? (anchor || undefined);
      } else if (BLOCK.has(name)) append("\n");
      if (name === "td" || name === "th") append(" | ");
    },
    ontext(text) {
      if (jsonLd !== null) jsonLd += text;
      if (inTitle) page.title += text;
      else if (used()) append(text);
    },
    onclosetag(name) {
      const open = stack.pop();
      if (name === "title") inTitle = false;
      if (name === "script" && jsonLd !== null) { readJsonLd(jsonLd, page); jsonLd = null; }
      if (open?.heading) {
        headingTag = "";
        const title = tidy(heading).replace(/\n/g, " ");
        // An id on the whole page says nothing about where this part is.
        if (!page.faq && FAQ_HEADING.test(title)) page.faq = { heading: title, ...(headingAnchor && !/^(main|content|root|app)$/i.test(headingAnchor) && { anchor: headingAnchor }) };
      }
      else if (used() && BLOCK.has(name)) append("\n");
      if (open?.skipped) skip--;
      if (open?.main) inMain--;
    },
  }, { decodeEntities: true });

  function append(text: string) {
    if (headingTag) heading += text;
    else body += text;
  }

  // Real pages nest a few dozen levels. Past the limit, keep what was read so far.
  try { parser.write(html); parser.end(); } catch (e) { if (!(e instanceof TooDeep)) throw e; }
  flush();
  page.sections = withoutTwins(page.sections);
  page.title = tidy(page.title);
  // A shop with a small login box in a corner is still a public page.
  page.login = password && page.sections.reduce((n, s) => n + s.text.length, 0) < 600;
  return page;
}

/** Many sites publish an FAQ twice: on the page, and as data for search engines. Two copies would look like two different
 *  answers to one question. The data is the cleaner copy, but if the two disagree, what visitors can see is right. */
function withoutTwins(sections: ParsedSection[]): ParsedSection[] {
  const seen = new Map(sections.filter((s) => !s.data).map((s) => [plain(s.heading), s]));
  const drop = new Set<ParsedSection>();
  for (const s of sections) {
    const shown = s.data && s.heading ? seen.get(plain(s.heading)) : undefined;
    if (!shown) continue;
    if (shown.text.startsWith(s.text) && shown.text.length < s.text.length + 80) shown.text = s.text; // only a link such as "Read more" was added
    drop.add(s);
  }
  return sections.filter((s) => !drop.has(s)).map(({ data: _, ...s }) => s);
}

const tidy = (s: string) =>
  s.replace(/[\u200b-\u200d\ufeff\u00ad]/g, "").replace(/[^\S\n]+/g, " ").split("\n").map((l) => l.trim().replace(/^\| /, "")).filter(Boolean).join("\n");

/** Shops publish exact prices and FAQs as structured data for search engines. It is more reliable than page text. */
function readJsonLd(raw: string, page: Page) {
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return; }
  const queue: any[] = [data];
  for (let n = 0; queue.length && n < 500; n++) {
    const node = queue.shift();
    if (Array.isArray(node)) { queue.push(...node); continue; }
    if (!node || typeof node !== "object") continue;
    if (node["@graph"]) queue.push(node["@graph"]);
    const type = [node["@type"]].flat();
    if (type.includes("FAQPage")) {
      for (const q of [node.mainEntity].flat()) {
        const answer = q?.acceptedAnswer?.text;
        if (typeof q?.name === "string" && typeof answer === "string") page.sections.push({ heading: tidy(q.name), text: tidy(htmlToText(answer)), data: true });
      }
    }
    if (type.includes("Product") && typeof node.name === "string") {
      const offers = [node.offers].flat().flatMap((o) => (o?.offers ? [o.offers].flat() : [o ?? {}]));
      const offer = offers[0] ?? {};
      // Sizes or colours at different prices: there is no single price to compare.
      const prices = new Set(offers.map((o) => parsePrice(o?.price ?? (o?.lowPrice === o?.highPrice ? o?.lowPrice : null))));
      const price = prices.size === 1 ? [...prices][0] : null;
      const currency = typeof offer.priceCurrency === "string" ? offer.priceCurrency : "";
      const stock = String(offer.availability ?? "").split("/").pop();
      const lines = [price !== null && `Price: ${currency} ${price}`, stock === "InStock" && "In stock", stock === "OutOfStock" && "Out of stock"];
      page.products.push({ name: node.name, price, currency, text: lines.filter(Boolean).join("\n") });
    }
  }
}

export const looksLikeHtml = (s: string) => /<\/?[a-z][^>]*>|&[a-z]+;|&#\d+;/i.test(s);

export function htmlToSections(value: string): Section[] {
  return parsePage(`<body>${value}`).sections;
}
export const htmlToText = (value: string): string =>
  looksLikeHtml(value) ? htmlToSections(value).map((s) => [s.heading, s.text].filter(Boolean).join("\n")).join("\n") : value;
