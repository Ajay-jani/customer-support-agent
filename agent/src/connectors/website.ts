// Any public website, read page by page the way a search engine does. Works when there is no database access at all.
import type { Source } from "../config.ts";
import type { Doc } from "../documents.ts";
import { parsePage } from "../html.ts";
import { isPrivatePath } from "../public.ts";
import { get, USER_AGENT } from "./http.ts";
import type { Loaded } from "./index.ts";

const NOT_PAGES = /\.(jpe?g|png|gif|webp|avif|svg|ico|css|js|mjs|json|xml|pdf|zip|mp4|webm|mp3|woff2?|docx?|xlsx?)$/i;
const PARALLEL = 4;
const SHOWS_PRICE = /[₹$€£]\s?\d|\d\s?(€|£|kr\b|zł)|\b(rs\.?|inr|usd|eur|gbp|aud|cad)\s?\d/i;

export async function loadWebsite(source: Extract<Source, { type: "website" }>, onProgress: (pages: number) => void = () => {}): Promise<Loaded> {
  const start = new URL(source.start);
  const maxPages = source.maxPages ?? 200;
  const notes: string[] = [];
  const rules = await robots(start.origin);
  const allowed = source.ignoreRobots ? () => true : rules.allowed;
  const exclude = (source.exclude ?? []).map((p) => p.toLowerCase());

  const queue: string[] = [];
  const seen = new Set<string>();
  const add = (href: string, base: string) => {
    if (!URL.canParse(href, base)) return;
    const u = new URL(href, base);
    u.hash = "";
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid|gclid|ref$)/.test(k)) u.searchParams.delete(k);
    if (u.origin !== start.origin || NOT_PAGES.test(u.pathname) || isPrivatePath(u.pathname)) return;
    if (exclude.some((e) => u.pathname.toLowerCase().startsWith(e)) || !allowed(u.pathname + u.search)) return;
    const key = u.origin + u.pathname.replace(/\/$/, "") + u.search;
    if (seen.has(key)) return;
    seen.add(key);
    queue.push(u.href);
  };
  add(start.href, start.href);
  for (const u of await sitemap(start.origin, rules.sitemaps)) add(u, start.href);

  const docs: Doc[] = [];
  const failed: string[] = [];
  let read = 0, gone = 0, thin = 0;
  const done = new Set<string>();
  const visit = async (url: string) => {
    let res;
    try { res = await get(url); } catch { failed.push(url); return; }
    // A page that redirects to another site is not this site's content.
    if (new URL(res.url).origin !== start.origin) return;
    // A deleted page is gone for good; anything else may only be a bad moment.
    if (res.status === 404 || res.status === 410) { gone++; return; }
    if (res.status !== 200) { failed.push(url); return; }
    if (!/html/i.test(res.type)) return;
    const page = parsePage(res.body);
    page.links.forEach((l) => add(l, res.url));
    // A redirect can end on a login page, whatever the first address was.
    if (page.noindex || page.login || isPrivatePath(new URL(res.url).pathname)) return;
    const address = page.canonical && URL.canParse(page.canonical, res.url) && new URL(page.canonical, res.url).origin === start.origin ? new URL(page.canonical, res.url).href : res.url;
    if (done.has(address)) return;
    done.add(address);
    const single = page.products.length === 1 ? page.products[0] : null;
    const sections = [...(single ? [{ heading: "", text: single.text }] : []), ...(page.description ? [{ heading: "", text: page.description }] : []), ...page.sections].filter((s) => s.text);
    if (page.sections.reduce((n, s) => n + s.text.length, 0) < 40) thin++;
    if (sections.length) docs.push({
      title: single?.name ?? (page.title.split(/\s+[|–—]\s+/)[0] || new URL(address).pathname), url: address, kind: single ? (source.kind ?? "product") : "page", sections, ...(page.faq && { faq: page.faq }),
      ...(single && { price: single.price, currency: single.currency }),
    });
  };
  while (queue.length && read < maxPages) {
    const batch = queue.splice(0, Math.min(PARALLEL, maxPages - read));
    read += batch.length;
    await Promise.all(batch.map(visit));
    onProgress(read);
  }
  if (!docs.length) throw new Error(`website ${start.origin}: no readable pages (${read} tried, ${failed.length} failed).`);
  if (queue.length) notes.push(`website: stopped at ${maxPages} pages with at least ${queue.length} left. Raise maxPages to read them.`);
  if (failed.length) notes.push(`website: ${failed.length} of ${read} pages could not be opened, such as ${failed[0]}.`);
  if (gone) notes.push(`website: ${gone} links lead to pages that no longer exist.`);
  if (thin) notes.push(`website: ${thin} of ${read} pages have almost no text in their HTML. If they are drawn by JavaScript, connect the database or API instead.`);
  docs.sort((a, b) => a.url.localeCompare(b.url)); // pages arrive in a random order; keep results repeatable
  dropRepeated(docs);
  // Products without a published price look like ordinary pages. "The cheapest" must not quietly leave them out.
  const folder = (d: Doc) => new URL(d.url).pathname.split("/").slice(0, -1).join("/");
  const shelves = new Set(docs.filter((d) => d.price !== undefined).map(folder).filter(Boolean));
  const beside = docs.filter((d) => d.price === undefined && shelves.has(folder(d)));
  // No price anywhere on the page: a product with its price on request, which the answer mentions.
  for (const d of beside) if (!d.sections.some((s) => SHOWS_PRICE.test(s.text))) Object.assign(d, { price: null, kind: source.kind ?? "product" });
  const unpriced = beside.filter((d) => d.price === undefined).length;
  if (unpriced) notes.push(`website: ${unpriced} pages next to your products publish no price data, so prices are not compared.`);
  return { docs, notes, incomplete: queue.length > 0 || failed.length > 0 || unpriced > 0, failedUrls: failed };
}

/** Banners, cookie notices and newsletter boxes stand on every page. One copy is enough: the others would match every question. */
function dropRepeated(docs: Doc[]) {
  if (docs.length < 5) return;
  const lines = (d: Doc) => d.sections.flatMap((s) => s.text.split("\n")).filter((l) => l.length >= 25);
  const count = new Map<string, number>();
  for (const d of docs) for (const l of new Set(lines(d))) count.set(l, (count.get(l) ?? 0) + 1);
  const kept = new Set<string>();
  for (const d of docs) {
    for (const s of d.sections) s.text = s.text.split("\n").filter((l) => {
      if (l.length < 25 || count.get(l)! < docs.length * 0.8) return true;
      return !kept.has(l) && !!kept.add(l);
    }).join("\n");
    d.sections = d.sections.filter((s) => s.text);
  }
  docs.splice(0, docs.length, ...docs.filter((d) => d.sections.length));
}

async function sitemap(origin: string, listed: string[]): Promise<string[]> {
  const urls: string[] = [];
  const queue = [...new Set([...listed, `${origin}/sitemap.xml`])];
  for (let n = 0; queue.length && n < 20; n++) {
    try {
      const res = await get(queue.shift()!);
      if (res.status !== 200) continue;
      for (const [, loc] of res.body.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
        const url = loc.replace(/&amp;/g, "&");
        if (!URL.canParse(url) || new URL(url).origin !== origin) continue;
        // Shopify writes "sitemap_products_1.xml?from=1&to=9", so look at the path only.
        (/\.xml(\.gz)?$/.test(new URL(url).pathname) ? queue : urls).push(url);
      }
    } catch { /* a sitemap is optional; links are followed anyway */ }
  }
  return urls;
}

/** The rules for all robots, or for this one by name. The longest matching rule wins, as in Google's reading of the standard. */
async function robots(origin: string): Promise<{ allowed: (path: string) => boolean; sitemaps: string[] }> {
  let text = "";
  try { const r = await get(`${origin}/robots.txt`); if (r.status === 200 && !/html/.test(r.type)) text = r.body; } catch { /* none */ }
  const me = USER_AGENT.split("/")[0];
  const rules: { allow: boolean; re: RegExp; length: number }[] = [];
  const sitemaps: string[] = [];
  let applies = false, inAgents = false;
  for (const line of text.split(/\r?\n/)) {
    const [, key, value] = line.replace(/#.*/, "").match(/^\s*([\w-]+)\s*:\s*(.*?)\s*$/) ?? [];
    if (!key) continue;
    if (/^sitemap$/i.test(key)) { if (URL.canParse(value) && new URL(value).origin === origin) sitemaps.push(value); continue; }
    if (/^user-agent$/i.test(key)) {
      if (!inAgents) applies = false;
      inAgents = true;
      if (value === "*" || value.toLowerCase() === me) applies = true;
    } else {
      inAgents = false;
      if (applies && value && /^(dis)?allow$/i.test(key)) {
        const pattern = value.replace(/[.+?^{}()|[\]\\]/g, "\\$&").replace(/\*+/g, ".*").replace(/\$(?!$)/g, "\\$");
        rules.push({ allow: /^allow$/i.test(key), re: new RegExp("^" + pattern), length: value.length });
      }
    }
  }
  const allowed = (path: string) => {
    const hit = rules.filter((r) => r.re.test(path)).sort((a, b) => b.length - a.length || Number(b.allow) - Number(a.allow))[0];
    return hit?.allow ?? true;
  };
  return { allowed, sitemaps };
}
