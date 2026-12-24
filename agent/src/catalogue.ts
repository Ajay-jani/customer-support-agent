// "Which is cheapest?", "anything under 5000?", "how many do you sell?" are sums, so code does them over every product.
// A search or an AI would only see a few products and could confidently name the wrong one.
import type { Doc } from "./documents.ts";
import { parsePrice, tokenize, withinDistance } from "./text.ts";

export interface CatalogueAnswer { text: string; docs: Doc[] }
const FILLER = new Set(tokenize("product products item items price prices priced cost costs budget rupees rs inr usd dollars euro euros pounds show list find recommend buy options cheap cheapest lowest least expensive highest priciest dearest catalogue range everything total wat wats whats wot wots ur u plz pls hi hii hello hey bro bhai sir madam"));
const NUMBER = String.raw`((?:rs\.?|inr|usd|₹|\$|€|£)?)\s*(\d+(?:[.,]\d+)*)(k?)(?![\d.,]*\d)(\s*(?:%|percent|days?|weeks?|months?|years?|hours?|minutes?|cm|mm|m|metres?|meters?|feet|ft|inch(?:es)?|kg|g|w|watts?|lumens?|people|guests|nights?)\b)?`;
const LOWER = String.raw`(?:over|above|more than|at least|min(?:imum)?|from)`;
const UPPER = String.raw`(?:no more than|not more than|not over|not above|under|below|less than|cheaper than|up ?to|within|at most|max(?:imum)?)`;
const PRICE_WORDS = ["cheapest", "expensive", "between", "under", "below", "price"];
/** Real words that only look like a misspelled price word. */
const REAL_WORDS = new Set(["cheaper", "cheaply", "extensive", "prices", "priced", "pricey"]);
interface Bound { value: number; strict: boolean }

export function answerFromCatalogue(question: string, docs: Doc[]): CatalogueAnswer | null {
  let q = question.toLowerCase().replace(/\p{L}{5,}/gu, (w) => REAL_WORDS.has(w) ? w : PRICE_WORDS.find((p) => w !== p && w[0] === p[0] && withinDistance(w, p, p.length >= 8 ? 2 : 1)) ?? w);
  const products = docs.filter((d) => d.price !== undefined);
  if (!products.length) return null;

  // Take every limit out of the question. Anything not fully understood means this is not a sum for code to do.
  const lows: Bound[] = [], highs: Bound[] = [];
  let unclear = false;
  const value = (symbol: string, n: string, k: string, unit?: string) => {
    const own = products.find((d) => d.currency)?.currency ?? "";
    if (unit || (/^[₹$€£]$/.test(symbol) && /^[₹$€£]$/.test(own) && symbol !== own)) unclear = true; // days, metres, or another currency
    const v = parsePrice(n);
    if (v === null) unclear = true;
    return (v ?? 0) * (k ? 1000 : 1);
  };
  q = q.replace(new RegExp(`between\\s+${NUMBER}\\s+(?:and|to|-)\\s+${NUMBER}`, "g"), (_, s1, n1, k1, u1, s2, n2, k2, u2) => {
    lows.push({ value: value(s1, n1, k1, u1), strict: false }); highs.push({ value: value(s2, n2, k2, u2), strict: false }); return " ";
  });
  const take = (words: string, into: Bound[]) => { q = q.replace(new RegExp(`\\b(${words})\\s+${NUMBER}`, "g"), (all, w, s, n, k, u) => {
    if (/^from$/.test(w)) return all;
    into.push({ value: value(s, n, k, u), strict: /^(over|above|more than|under|below|less than|cheaper than)$/.test(w) }); return " ";
  }); };
  take(UPPER, highs);
  take(LOWER, lows);
  const cheapest = /\b(cheapest|lowest[- ]pric\w*|least expensive|lowest cost)\b/.test(q);
  const dearest = /\b(most expensive|priciest|highest[- ]pric\w*|dearest)\b/.test(q);
  const count = /\bhow many\b/.test(q) && /\b(sell|have|offer|are there)\b/.test(q);
  if (!(lows.length || highs.length || cheapest || dearest || count)) return null;
  if (unclear || lows.length > 1 || highs.length > 1 || (cheapest && dearest) || /\b(not|no|without|except|nothing|neither|or)\b|n['’]t\b/.test(q)) return null;

  // What is left after the price words must describe the product by name or kind. If it does not ("free shipping over
  // 5000", "cheapest dimmable lamp"), this is a different question and code must not pretend to have understood it.
  const rest = tokenize(q.replace(/[\d,.]+k?\b/g, " ")).filter((w) => !FILLER.has(w));
  const matching = products.filter((d) => { const own = new Set(tokenize(`${d.title} ${d.kind}`)); return rest.every((w) => own.has(w)); });
  if (!matching.length) return null;
  // "Cheapest lamp" when only some product names contain "lamp" but the descriptions of others do too: comparing just the
  // names would give a confident wrong answer, so leave it. The owner can fix this for good with "kind": "lamp".
  const others = products.filter((d) => !matching.includes(d));
  if (rest.length && others.some((d) => { const all = new Set(tokenize([d.title, d.kind, ...d.sections.map((s) => `${s.heading} ${s.text}`)].join(" "))); return rest.every((w) => all.has(w)); })) return null;

  // "How many lamps are in the Rangoli?" asks about one product, not about the range.
  if (count && matching.length === 1 && products.length > 1) return null;

  const priced = matching.filter((d) => d.price !== null).sort((a, b) => a.price! - b.price! || a.title.localeCompare(b.title));
  const missing = matching.length - priced.length;
  const note = missing ? `\n${missing === 1 ? "1 other has" : `${missing} others have`} no single price listed, so I couldn't compare ${missing === 1 ? "it" : "them"}.` : "";
  const show = (d: Doc) => `${d.title}: ${d.currency ?? ""}${/[a-z]$/i.test(d.currency ?? "") ? " " : ""}${d.price!.toLocaleString("en-IN")}`;
  const noun = (n: number) => (n === 1 ? "product" : "products");

  if (count && !lows.length && !highs.length) return { text: `The site lists ${matching.length} matching ${noun(matching.length)}.`, docs: matching.slice(0, 5) };
  if (!priced.length) return null;

  const inRange = (d: Doc) => lows.every((b) => (b.strict ? d.price! > b.value : d.price! >= b.value)) && highs.every((b) => (b.strict ? d.price! < b.value : d.price! <= b.value));
  const found = priced.filter(inRange);
  if (!found.length) {
    const middle = highs[0]?.value ?? lows[0].value;
    const closest = priced.reduce((a, b) => (Math.abs(b.price! - middle) < Math.abs(a.price! - middle) ? b : a));
    return { text: `None of the ${priced.length} matching ${noun(priced.length)} with a listed price ${priced.length === 1 ? "falls" : "fall"} in that range. The closest is:\n${show(closest)}${note}`, docs: [closest] };
  }
  if (cheapest || dearest) {
    const target = cheapest ? found[0].price : found[found.length - 1].price;
    const best = found.filter((d) => d.price === target);
    return { text: `Of the ${found.length} matching ${noun(found.length)} with a listed price, the ${cheapest ? "lowest" : "highest"} priced ${best.length > 1 ? "are" : "is"}:\n${best.slice(0, 5).map(show).join("\n")}${note}`, docs: best.slice(0, 5) };
  }
  const extra = found.length > 5 ? `\n...and ${found.length - 5} more.` : "";
  return { text: `${found.length} ${found.length === 1 ? "product matches" : "products match"}:\n${found.slice(0, 5).map(show).join("\n")}${extra}${note}`, docs: found.slice(0, 5) };
}
