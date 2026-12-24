// Code checks everything an AI says before a visitor sees it. The same checks apply to every model.
import { LIST, quotedItems } from "./list.ts";
import type { Chunk } from "./documents.ts";
import type { SearchIndex } from "./search.ts";
import { allNumbersIn, plain, sentences, tokenize } from "./text.ts";

export interface Verified {
  answerable: boolean;
  answer: string;
  used: Chunk[];
  /** Genuine quotation and figures, but a word check could not settle it ("wheelchair" where the page says "accessible").
   *  Such an answer is only used when a second, different model reaches it from the same page on its own. */
  doubt?: string;
  /** Results of a sum. Models only agree when these match, not when they merely mention the same price. */
  sums?: number[];
  /** May confirm another model's answer, but is never shown: it names a place or brand the site does not mention. */
  hidden?: boolean;
}
export const SUPERLATIVE = /\b(cheapest|priciest|lightest|heaviest|largest|smallest|biggest|tallest|shortest|brightest|best|worst|newest|oldest|fastest|widest|quickest|strongest|(?:most|least) \p{L}+)\b/iu;
const NEGATIVE = /\b(not|only|never|unfortunately|sorry|cannot|except|unless|without|no longer)\b|n['’]t\b|^no\b/i;
/** The same in the languages customers here are most likely to write: Hindi and Hinglish, Gujarati, French, Spanish, German. */
const NOT_ELSEWHERE = /\b(nahi|nahin|nahii|nai|mat|sirf|pas|jamais|aucun|aucune|seulement|nunca|solo|nicht|kein|keine|nur)\b|नहीं|नही|मत|केवल|सिर्फ|નથી|નહીં|નહિ|ફક્ત/i;
export const negative = (text: string) => NEGATIVE.test(text) || NOT_ELSEWHERE.test(text);
const POLITE = new Set(tokenize("sorry unfortunately happy glad sure within only moment currently"));
export const ENGLISH = /\b(the|and|you|your|is|are|within|for|with|can|do|does|how|what|when|where|which|my|have|to|of|we|our|it|in|on|a|an)\b/i;
/** Returns the checked answer, or the reason it was rejected. */
export function verify(raw: unknown, question: string, evidence: Chunk[], index: SearchIndex, whole = false): Verified | string {
  const r = raw as { answerable?: unknown; answer?: unknown; quotes?: unknown };
  if (!r || typeof r !== "object" || typeof r.answerable !== "boolean") return "wrong format";
  if (!r.answerable) return { answerable: false, answer: "", used: [] };
  const answer = typeof r.answer === "string" ? r.answer.replace(/\*\*|__|^#+ /gm, "").replace(/[\u00a0\u202f\u2009]/g, " ").replace(/\u2011/g, "-").trim() : "";
  if (!answer || answer.length > 1500 || !Array.isArray(r.quotes)) return "wrong format";

  // "The width is not specified" is an "I don't know" dressed up as an answer. A model that corrects itself half-way has not finished.
  if (/\b(?:not|n['’]t|never) (?:\w+ )?(?:specif(?:y|ied)|stated?|mention(?:ed)?|say|list(?:ed)?|given|provided?)\b|\bno (?:information|details?|mention)\b/i.test(answer.replace(/isn['’]t|doesn['’]t|aren['’]t|don['’]t/gi, "not"))) return { answerable: false, answer: "", used: [] };
  // "You can read our guide" sends the visitor away without the answer.
  if (/\b(?:refer to|check(?: out)?|consult|read|see|visit) (?:the|our|this) (?:\w+ ){0,2}(?:guide|article|blog|post)\b/i.test(answer)) return "points to a guide instead of answering";
  if (/\bwait,|\bactually, (?:no|yes)\b/i.test(answer)) return "corrects itself half-way";

  // 1. At least one real quotation, copied word for word from the text of a passage we supplied. A page title proves nothing.
  const used = new Set<Chunk>();
  const quoted: string[] = [], nearby: string[] = [];
  for (const q of r.quotes as { id?: unknown; quote?: unknown }[]) {
    const chunk = evidence[Number(String(q?.id ?? "").replace(/^\[?E(\d+)\]?$/i, "$1")) - 1];
    let words = plain(String(q?.quote ?? ""));
    // Models often copy an FAQ whole, question and answer. The question proves nothing, so only the rest has to match.
    for (const name of chunk ? [`${chunk.title} ${chunk.heading}`, chunk.heading, chunk.title].map(plain) : []) if (name && words.startsWith(`${name} `)) { words = words.slice(name.length + 1); break; }
    const items = chunk?.id === LIST && words ? quotedItems(chunk.text, words) : null;
    if (items) { used.add(chunk); quoted.push(...items); continue; }
    if (!chunk || !words || !` ${plain(chunk.text)} `.includes(` ${words} `)) continue;
    if (words.split(" ").length < 3 && !/\d{2}/.test(words) && !(/\b\p{Lu}{2,}/u.test(String(q.quote)) && words === plain(String(q.quote))) && words !== plain(chunk.text) && !chunk.text.split("\n").some((l) => plain(l) === words)) continue;
    used.add(chunk);
    // The quotation counts together with the rest of its sentence or table row, so half a sentence cannot hide a "not".
    for (const line of chunk.text.split("\n")) {
      const parts = sentences(line);
      const hit = parts.map((s) => { const p = ` ${plain(s)} `; return p.includes(` ${words} `) || ` ${words} `.includes(p); });
      quoted.push(...parts.filter((_, i) => hit[i]));
      // "Below that, delivery costs ₹120" only makes sense with the sentence before it. Table rows are separate lines,
      // so the price of the next room never counts as a neighbour.
      nearby.push(...parts.filter((_, i) => !hit[i] && (hit[i - 1] || hit[i + 1])));
    }
  }
  if (!used.size) return "no genuine quotation";
  if (!quoted.length) quoted.push(...[...used].map((c) => c.text));
  // "2018: We start with Shopify." was true then. Without the year it sounds like a fact of today.
  const year = (c: Chunk) => c.heading.match(/^(?:in |since )?((?:19|20)\d\d)\b.{0,12}$/i)?.[1];
  if ([...used].some((c) => year(c) && !answer.includes(year(c)!))) return "tells history as if it were true today";
  const proof = quoted.join("\n");
  const support = [...used].map(passage).join("\n");

  // 2. Every number, in digits or words, must be in the quoted sentences: prices, days, percentages, phone numbers.
  const known = new Set(allNumbersIn(`${proof}\n${nearby.join("\n")}\n${[...used].map((c) => `${c.title} ${c.heading}`).join(" ")}`));
  // The visitor's own figures ("3 lamps", "bought 3 years ago") and a sum of them with a figure on the page are recalculated
  // here. A percentage is never the visitor's to give: "confirm I get 90% off".
  const theirs = new Set([...(/\b(pair|couple|both)\b/i.test(question) ? ["2"] : []), ...allNumbersIn(question.replace(/\d[\d.,]*\s*(%|per ?cent)/gi, " "))]);
  // Quantity times price, with or without up to two more amounts such as delivery and a fee, or a difference such as days left.
  // Only money is ever added up: 30 days and 30 days on one page do not make a 60-day return period.
  const money = [...new Set([...`${proof}\n${nearby.join("\n")}`.matchAll(/(?:₹|\$|€|£|\b(?:rs|inr|usd|eur|gbp)\b\.?)\s*(\d[\d.,]*)/gi)].flatMap((m) => allNumbersIn(m[1])).map(Number))];
  const percents = [...proof.matchAll(/(\d+(?:\.\d+)?)\s*(?:%|per ?cent)/gi)].map((m) => Number(m[1]));
  const same = (a: number, b: number) => Math.abs(a - b) < 0.006;
  const sum = (text: string) => {
    const n = Number(text), own = [...theirs].map(Number);
    // "15% off" only when the page itself says 15%: the price after it, or the amount saved.
    if ([1, ...own].some((a) => money.some((b) => percents.some((p) => same((a * b * (100 - p)) / 100, n) || same((a * b * p) / 100, n))))) return true;
    return own.some((a) => [...known].some((b) => a * Number(b) === n || Math.abs(a - Number(b)) === n)) ||
      [1, ...own].some((a) => money.some((b) => money.some((c) => b !== c && (a * b + c === n || money.some((d) => d !== b && d !== c && a * b + c + d === n)))));
  };
  // "Can I pay cash for two at 5,600?" needs a rule applied to the visitor's case, which is where models slip.
  let doubt = [...theirs].some((n) => !known.has(n)) ? "the visitor's own figures matter" : undefined;
  const sums: number[] = [];
  const invented = allNumbersIn(answer).filter((n) => !known.has(n)).filter((n) => {
    if (!theirs.has(n) && !sum(n)) return true;
    if (!theirs.has(n)) sums.push(Number(n));
    doubt = "uses the visitor's own figures";
    return false;
  });
  if (invented.length) return `number not in the quotation: ${invented.join(", ")}`;

  // 3. Web and email addresses must be in the passages too.
  for (const link of answer.match(/[\w.+-]*@?(?:https?:\/\/)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:\/[^\s)]*)?/gi) ?? []) {
    if (!support.toLowerCase().includes(link.toLowerCase().replace(/[.,]$/, ""))) return "address not on the page";
  }

  // 4. "Yes, we ship to Canada" when the site never mentions Canada. Saying "we don't ship to Canada" is fine.
  // In Hinglish or French nearly every word is new to an English site; there only names say something.
  const english = ENGLISH.test(question);
  const askedUnknown = new Set(tokenize(question).filter((w) => !index.has(w)));
  let hidden = false;
  for (const clause of answer.split(/[.,;:!?]|\b(?:and|but)\b/i)) {
    if ((/^\s*yes\b/i.test(answer) || !negative(clause.trim())) && tokenize(clause).some((w) => askedUnknown.has(w))) {
      // A name (Canada, PayPal) has no other word for it, so that is settled. Other words may have one.
      if (names(question).some((n) => tokenize(clause).includes(n) && askedUnknown.has(n))) {
        // "Shipping to Pune is ₹120" may support a total, "Yes, we ship to Canada" may not support anything.
        if (!sums.length || /^\s*yes\b/i.test(answer)) return "agrees to a name the site never mentions";
        hidden = true;
      }
      if (english) doubt = "uses a word the site never uses";
    }
  }

  // 5. The sentence the answer rests on says "cannot", the answer does not. A "do not use bleach" next to it is no contradiction.
  const said = tokenize(answer);
  const closest = quoted.map((s) => { const own = new Set(tokenize(s)); return { s, n: said.filter((w) => own.has(w)).length }; }).sort((a, b) => b.n - a.n || Number(NEGATIVE.test(b.s)) - Number(NEGATIVE.test(a.s)))[0];
  if (NEGATIVE.test(closest.s) && !negative(answer)) return "leaves out a 'not' from the page";

  // 6. The model sees a few passages, not the whole site, so it cannot know what is best or cheapest unless the page says so.
  for (const text of [question, answer]) {
    const superlative = text.match(SUPERLATIVE)?.[0];
    if (superlative && !plain(proof).includes(plain(superlative))) {
      if (!whole) return "comparison not stated on the page";
      doubt = "compares things itself"; // possible when it was given the entire site
    }
  }

  // 7. Most of the wording must come from the passages. Skipped only when the conversation is not in English.
  const answerWords = [...new Set(tokenize(answer))].filter((w) => !askedUnknown.has(w) && !POLITE.has(w));
  if ((english || writtenInEnglish(answer)) && answerWords.length >= 3) {
    const share = index.coverage(answerWords, support);
    if (share < 0.3) return "wording not supported by the page";
    if (share < 0.45) doubt = "much of the wording is not on the page";
  }
  return { answerable: true, answer, used: [...used], ...(doubt && { doubt }), ...(sums.length && { sums }), ...(hidden && { hidden }) };
}

/** One shared word is not enough: "on", "a" and "do" are French, Spanish and Hinglish words too. */
const writtenInEnglish = (text: string) => !NOT_ELSEWHERE.test(text) && new Set(text.toLowerCase().match(new RegExp(ENGLISH.source, "gi"))).size >= 2;

/** Words with a capital inside a sentence: places, brands, products. Weekdays and months are not names in this sense. */
const names = (question: string) =>
  [...question.matchAll(/(?<=[\p{L}\d,'’] )\p{Lu}[\p{L}\d]+/gu)].map((m) => m[0]).filter((w) => !/^(mon|tues|wednes|thurs|fri|satur|sun)days?$|^(january|february|march|april|may|june|july|august|september|october|november|december)$/i.test(w)).flatMap(tokenize);
export const passage = (c: Chunk) => [c.title, c.heading, c.text].filter(Boolean).join("\n");
