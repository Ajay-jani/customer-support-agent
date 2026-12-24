// "How does this site work?", "what do you sell?" No single page answers these, but the site as a whole does.
// The description is put together from the content itself, so it is true for any site and never out of date.
import type { Config } from "./config.ts";
import type { Chunk } from "./documents.ts";
import type { Knowledge } from "./knowledge.ts";
import { plain, rawWords, withinDistance } from "./text.ts";

const SITE = "(?:web ?site|site|web ?page|page|shop|store|company|business|platform|app|portal)";
const ABOUT_SITE = [
  `^(?:please )?(?:can you )?(?:tell me |explain |show me |know )?how (?:do |does |is |to )?(?:this |the |your |ur |our )?${SITE} (?:is |does )?(?:work|works|working|use|used)$`,
  `^how (?:do|can|should|to) (?:i |we )?use(?: this| the| your)?(?: ${SITE})?$`,
  // "How do I start?" alone is asked by a customer who wants the first step, not a tour of the website.
  "^how (?:do|can|should|to) (?:i |we )?(?:start|begin) (?:with|on|using) (?:this |the |your )?(?:web ?site|site|web ?page|page|app|portal|platform)$",
  `^what(?:s| is| are)? (?:this|the|your|ur|on this|on the|on your) ${SITE}(?: is)?(?: about| for| all about| do| does)?$`,
  `^what does (?:this|the|your|ur) ${SITE} (?:do|sell|offer|have)$`,
  `^what (?:all )?(?:do |can |does |did |things )?(?:you|u|ya|you guys|u guys)(?: guys| all)? (?:sell|sells|do|offer|have|make|provide)(?: here| on (?:this|the|your) ${SITE})?$`,
  `^(?:tell me |explain |know |something )?(?:more )?about (?:this|the|your|ur|us|you)(?: ${SITE})?$`,
  `^(?:ye |yeh |is |this )?${SITE} (?:kya hai|kya he|kya h|kis bare me hai|kaise kaam karta hai|kaise kaam karti hai|kaise kam karti hai|kaise chalti hai)$`,
].map((p) => new RegExp(p));
const ABOUT_ME = /^(?:who|what) (?:are|r) (?:you|u)$|^(?:are|r) (?:you|u) (?:a |an )?(?:bot|robot|ai|human|real|real person|person|machine)$|^(?:what|how) (?:can|do|could) (?:you|u) (?:help|do|answer)(?: me| us)?(?: with| here)?$|^what can i ask(?: you| here)?$|^(?:i need |need |please )?help(?: me)?(?: please)?$/;
const WORDS = ["website", "work", "works", "working", "about", "sell", "what", "does", "shop", "store", "help", "explain", "offer", "company", "business"];

export function wantsOverview(question: string): "site" | "me" | null {
  const words = rawWords(question);
  if (words.length > 12) return null;
  const q = words.map((w) => (/^w[aho]*t$|^wut$/.test(w) ? "what" : w === "dose" ? "does" : w)).map((w) => (w.length < 4 || WORDS.includes(w) || /^(tell|well|word|words|shot|stop|step)$/.test(w) ? w : WORDS.find((x) => withinDistance(w, x, x.length >= 7 ? 2 : 1)) ?? w))
    .filter((w) => !/^(plz|pls|please|hi|hii|hello|hey|bro|sir|exactly|actually|basically|ok|so|and)$/.test(w)).join(" ");
  return ABOUT_ME.test(q) ? "me" : ABOUT_SITE.some((p) => p.test(q)) ? "site" : null;
}

const list = (items: string[], max: number) => items.slice(0, max).join(", ") + (items.length > max ? ` and ${items.length - max} more` : "");

export function overview(knowledge: Knowledge, config: Config, forAi = false): { text: string; sources: { title: string; url: string }[] } {
  const name = (t: string) => t.split(/ [|–—-] /)[0].trim();
  const products = knowledge.docs.filter((d) => d.price !== undefined);
  const questions = knowledge.docs.filter((d) => d.price === undefined && d.title.endsWith("?"));
  const pages = [...new Map(knowledge.docs.filter((d) => !products.includes(d) && !questions.includes(d)).map((d) => [name(d.title), d])).values()];
  const priced = products.filter((d) => d.price !== null).sort((a, b) => a.price! - b.price!);
  const money = (i: number) => { const d = priced.at(i)!; return `${d.currency ?? ""}${/[a-z]$/i.test(d.currency ?? "") ? " " : ""}${d.price!.toLocaleString("en-IN")}`; };
  // Counting is only honest when the whole site was read.
  const count = (n: number) => (knowledge.complete ? `${n} ` : "");
  // Many sites explain themselves: "What does Acme do?" Their own words are the best description.
  const named = plain(config.siteName), own = [`what does ${named} do`, `what is ${named}`, `who is ${named}`, `who are ${named}`].map((q) => knowledge.index.questions.get(q)?.chunk).find(Boolean);
  if (own && !forAi) return { text: `${own.text}\n\nAsk me anything about ${config.about}.`, sources: [{ title: own.heading ? own.title : config.siteName, url: own.url }] };
  const lines = [`This is the ${config.siteName} website. I can help you with ${config.about}.`];
  if (products.length) lines.push(`Products: ${count(products.length)}in total, including ${list(products.map((d) => name(d.title)), 4)}.`.replace("Products: in total, including", "Products include")
    + (knowledge.complete && priced.length > 1 ? ` Listed prices run from ${money(0)} to ${money(-1)}.` : ""));
  if (pages.length) lines.push(`Pages: ${list(pages.map((d) => name(d.title)), 7)}.`);
  if (forAi && questions.length) lines.push(`Common questions: ${list(questions.map((d) => d.title), 3)}.`.replace("?.", "?"));
  lines.push("Open a page below, or ask me in your own words and I'll find the answer on this website.");
  const about = pages.filter((d) => /\b(about|how (it|we|this)|our story|guide|getting started)\b/i.test(d.title));
  return { text: lines.join("\n"), sources: [{ title: `${config.siteName} home page`, url: config.siteUrl }, ...[...new Set([...about, ...pages])].slice(0, 3).map((d) => ({ title: name(d.title), url: d.url }))] };
}

/** The same description as a passage for the AI, for the many ways to ask that no list of patterns covers. */
export function overviewChunk(knowledge: Knowledge, config: Config): Chunk {
  return { id: -1, doc: -1, title: `About the ${config.siteName} website`, heading: "", url: config.siteUrl, text: overview(knowledge, config, true).text };
}
