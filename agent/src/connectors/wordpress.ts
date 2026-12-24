// Any WordPress site through its built-in public API, including WooCommerce products. No plugin or password needed.
// The API returns published content only, so drafts and private pages cannot leak into answers.
import type { Source } from "../config.ts";
import type { Doc } from "../documents.ts";
import { htmlToSections, htmlToText } from "../html.ts";
import { isPrivatePath } from "../public.ts";
import { getJson } from "./http.ts";
import type { Loaded } from "./index.ts";

export async function loadWordPress(source: Extract<Source, { type: "wordpress" }>): Promise<Loaded> {
  const out: Loaded = { docs: [], notes: [] };
  const base = source.url.replace(/\/$/, "");
  // Sites with "plain" permalinks only answer on ?rest_route=.
  const pretty = await getJson(`${base}/wp-json/`).then(() => true, () => false);
  const api = (path: string, query: string) => (pretty ? `${base}/wp-json${path}?${query}` : `${base}/?rest_route=${path}&${query}`);

  const all = async (path: string, query = "") => {
    const items: any[] = [];
    for (let page = 1, pages = 1; page <= pages && page <= 100; page++) {
      const { data, headers } = await getJson(api(path, `per_page=100&page=${page}${query}`));
      items.push(...data);
      pages = Number(headers.get("x-wp-totalpages")) || 1;
      if (page === 100 && pages > 100) out.incomplete = true, out.notes.push(`wordpress ${path}: only the first 10,000 items were read.`);
    }
    return items;
  };

  for (const type of source.postTypes ?? ["pages", "posts"]) {
    const items = await all(`/wp/v2/${type}`, "&_fields=title,link,content");
    let empty = 0;
    for (const p of items) {
      // Shop plugins keep their cart and account as ordinary pages.
      if (p.content?.protected || !URL.canParse(p.link) || isPrivatePath(new URL(p.link).pathname)) continue;
      const sections = htmlToSections(p.content?.rendered ?? "");
      if (!sections.length) { empty++; continue; }
      out.docs.push({ title: htmlToText(p.title?.rendered ?? ""), url: p.link, kind: type, sections });
    }
    if (empty) out.notes.push(`wordpress ${type}: ${empty} of ${items.length} have no text and were skipped.`);
  }

  if (source.products) {
    for (const p of await all("/wc/store/v1/products")) {
      const minor = p.prices?.currency_minor_unit ?? 2;
      // Products with a price range have no single price. A product with no price at all is reported as 0, exactly like a
      // free one; only the empty display price tells them apart.
      const price = p.prices?.price && p.price_html && !p.prices.price_range ? Number(p.prices.price) / 10 ** minor : null;
      const lines = [
        price !== null && `Price: ${htmlToText(p.prices.currency_prefix ?? "")}${price}${htmlToText(p.prices.currency_suffix ?? "")}`,
        p.is_in_stock === true ? "In stock" : p.is_in_stock === false && "Out of stock",
        ...(p.attributes ?? []).map((a: any) => `${a.name}: ${(a.terms ?? []).map((t: any) => t.name).join(", ")}`),
        p.sku && `Product code: ${p.sku}`,
      ].filter(Boolean).join("\n");
      const doc: Doc = {
        title: htmlToText(p.name), url: p.permalink, kind: [source.kind ?? "product", ...(p.categories ?? []).map((c: any) => htmlToText(c.name))].join(" "), price, currency: htmlToText(p.prices?.currency_prefix || p.prices?.currency_code || ""),
        sections: [{ heading: "", text: lines }, ...htmlToSections(p.short_description ?? ""), ...htmlToSections(p.description ?? "")].filter((s) => s.text),
      };
      out.docs.push(doc);
    }
  }
  return out;
}
