// "Give me the FAQ link", "where is your portfolio?" These ask for a page, not for a sentence on one. The page is looked up
// by its name and address, without AI, so the link is always one that exists on the site.
import type { Knowledge } from "./knowledge.ts";
import { rawWords, stem, withinDistance } from "./text.ts";

interface Link { title: string; url: string; /** The heading or question on that page, so that the link can open right there. */ at?: string }
interface SitePage extends Link { /** Title and address as words. */ names: string[]; questions: string[]; /** Nothing but questions: the FAQ page, whatever it is called. */ onlyQuestions: boolean; faq?: { heading: string; anchor?: string } }
export type PageReply =
  | { found: "pages"; pages: Link[] }
  | { found: "faq"; how: "page" | "section" | "spread" | "topic"; pages: Link[]; heading?: string; questions: string[] }
  | { found: "main"; pages: Link[] }
  | { found: "none"; asked: string };

/** Words of the request itself. What is left names the page. */
const FILLER = new Set(("a an the and or of for to in on at from with me us i we you u your ur our this that is are it s be can could would will like please pls plz kindly just hi hello hey thanks "
  + "give send share show open get take go see view find need want provide tell have has do does there any where what whats which direct exact full official proper correct all list main home homepage "
  + "link links url urls page pages webpage web website site websites address section online company here about related regarding ka ki ke ko do dedo de bhejo chahiye kaha kahan hai mujhe दो का की के मुझे पेज").split(" "));

/** Pages nearly every site has, under many names. `nav`: the visitor wants the page itself, also without the word "link". */
const KINDS: { key: string[]; also: string[]; nav: boolean }[] = [
  { key: ["contact"], also: ["form"], nav: true },
  { key: ["terms", "tos", "tnc", "conditions"], also: ["use", "service", "policy"], nav: true },
  { key: ["privacy"], also: ["policy", "data"], nav: true },
  { key: ["careers", "career", "jobs", "vacancies"], also: [], nav: true },
  { key: ["portfolio", "projects"], also: ["work", "previous", "past", "recent"], nav: true },
  { key: ["blog", "blogs", "news", "articles"], also: ["posts"], nav: true },
  { key: ["services", "service"], also: [], nav: false },
  { key: ["pricing", "prices", "price", "plans"], also: [], nav: false },
  { key: ["returns", "return", "refund", "refunds", "exchange"], also: ["policy"], nav: false },
  { key: ["shipping", "delivery"], also: ["policy"], nav: false },
];
const FAQ_WORD = /^(f+a+q+s?|fqas?|qna)$/;
const FAQ_NAME = /\b(faqs?|frequently asked|help ?cent(er|re)|common questions|questions and answers)\b/i;

const pathOf = (url: string) => { const p = new URL(url).pathname; try { return decodeURIComponent(p); } catch { return p; } };
/** "/terms-of-use" -> "Terms of use" */
function readable(url: string): string {
  const name = (pathOf(url).split("/").filter(Boolean).pop() ?? "").replace(/\.\w{2,5}$/, "").replace(/[-_]+/g, " ").trim();
  return /^faqs?$/i.test(name) ? "FAQ" : name.charAt(0).toUpperCase() + name.slice(1);
}

/** One entry per address. A database often keeps every FAQ as its own row, shown together on one page ("/help#returns"). */
function sitePages(knowledge: Knowledge): SitePage[] {
  let pages = remembered.get(knowledge.index);
  if (!pages) remembered.set(knowledge.index, (pages = readPages(knowledge)));
  return pages;
}
/** Worked out once for every version of the content: a large site has thousands of pages. */
const remembered = new WeakMap<object, SitePage[]>();

function readPages(knowledge: Knowledge): SitePage[] {
  const groups = new Map<string, typeof knowledge.docs>();
  for (const d of knowledge.docs) {
    const url = d.url.split("#")[0], list = groups.get(url);
    if (list) list.push(d); else groups.set(url, [d]);
  }
  // Only questions the agent can answer word for word are offered.
  const known = new Set([...knowledge.index.questions.values()].map((q) => q.text));
  return [...groups].filter(([url]) => URL.canParse(url)).map(([url, docs]) => {
    const title = docs.length === 1 && !docs[0].title.endsWith("?") ? docs[0].title : readable(url) || docs[0].title;
    const questions = [...new Set(docs.flatMap((d) => [d.title, ...d.sections.map((s) => s.heading)]).filter((q) => q.endsWith("?") && known.has(q)))];
    return { url, title, names: rawWords(`${title} ${readable(url)}`), faq: docs.find((d) => d.faq)?.faq, questions, onlyQuestions: questions.length >= 3 && docs.every((d) => d.title.endsWith("?")) };
  });
}

const same = (a: string, b: string) => stem(a) === stem(b) || (a.length >= 5 && b.length >= 5 && a[0] === b[0] && withinDistance(a, b, a.length >= 8 ? 2 : 1));
const holds = (p: SitePage, w: string) => p.names.some((n) => same(w, n));
/** The page with the fewest other words in its name is the closest: "Services" before "Accessibility services". */
const closest = (pages: SitePage[]) => [...pages].sort((a, b) => new Set(a.names.map(stem)).size - new Set(b.names.map(stem)).size || a.url.length - b.url.length);
const mostQuestions = (pages: SitePage[]) => [...pages].sort((a, b) => b.questions.length - a.questions.length);
/** A page titled "The rules." is shown as "Terms of use" when that is what was asked for. */
const link = (p: SitePage, asked: string[]): Link => ({ url: p.url, title: asked.some((w) => rawWords(p.title).some((n) => same(w, n))) ? p.title : readable(p.url) || p.title });

/** Null when the visitor does not ask for a page: then the question is answered as usual. `recent`: the page of the last reply. */
export function findPage(question: string, knowledge: Knowledge, siteName: string, recent?: Link): PageReply | null {
  const one = findOne(question, knowledge, siteName, recent);
  if (one && one.found !== "none") return one;
  // "The FAQ link and the contact link": only when every part is a page.
  const parts = question.split(/\s+(?:and|aur|&)\s+|,\s*/i).filter((p) => p.trim());
  if (parts.length < 2 || parts.length > 4 || !/\b(links?|urls?|pages?)\b/i.test(question)) return one;
  const found = parts.map((p) => findOne(p, knowledge, siteName) ?? findOne(`${p} link`, knowledge, siteName));
  return found.every((f) => f && f.found !== "none") ? { found: "pages", pages: found.flatMap((f) => (f as { pages: Link[] }).pages.slice(0, 1)) } : one;
}

function findOne(question: string, knowledge: Knowledge, siteName: string, recent?: Link): PageReply | null {
  const words = rawWords(question.replace(/\bt\s*&\s*c('?s)?\b/gi, "tnc").replace(/\bq\s*&\s*a\b/gi, "qna").replace(/\b(frequently asked|common) questions?\b/gi, "faq")
    .replace(/लिंक/g, "link").replace(/\b(see|view|show me|examples of) (?:some )?(?:of )?(your|ur) (?:previous |past |recent |old )?work\b/gi, "$1 $2 portfolio"));
  if (!words.length || words.length > 14) return null;
  const text = words.join(" "), own = rawWords(siteName);
  const saysLink = /\b(links?|urls?|web address)\b/.test(text), saysPage = /\b(web)?pages?\b/.test(text), direct = (saysLink || saysPage)
    // Services and subjects, not a wish to open a page.
    && !/\blink (building|juice|in bio)\b|\b(single|landing|web) ?pages? \w+|\bpages? (speed|design|builder|limit|cost|load|rank)/.test(text);
  const verb = /^((hi|hello|hey|please|pls|plz|kindly) )*((can|could|will|would) (you|u) )?((please|pls|plz|kindly) )?(give|send|share|show|open|provide|get me|take me|go to|find|tell)\b/.test(text);
  const where = /\bwhere (is|are|can|do)\b|\b(do|does) .{0,25}\bhave\b|\b(is|are) there\b|\b(need|want)\b.{0,12}\b(link|url)\b/.test(text);
  // "How do I link my account?" and "Can you fix a slow page?" only happen to contain the word.
  const statement = !/^(how|why|when|who|can|could|does|did|do|is|are|will|should|i|we|my)\b/.test(text);
  if (!verb && !where && !statement) return null;

  const topic = words.filter((w) => !FILLER.has(w) && !own.includes(w));
  const pages = sitePages(knowledge);
  if (!topic.length) {
    if (!direct && !/^about$|^home ?page$/.test(text)) return null;
    if (/\babout (us|you|ur|your|the company|page)\b|^about$/.test(text)) {
      const about = closest(pages.filter((p) => p.names.includes("about")))[0];
      return about ? { found: "pages", pages: [link(about, ["about"])] } : { found: "none", asked: "about us" };
    }
    if (/\b(links|urls|pages)\b/.test(text)) {
      const main = KINDS.flatMap((k) => { const p = closest(pages.filter((x) => k.key.some((w) => x.names.includes(w))))[0]; return p ? [link(p, k.key)] : []; });
      const first = pages.filter((p) => pathOf(p.url).split("/").filter(Boolean).length <= 1).map(({ title, url }) => ({ title, url }));
      return { found: "main", pages: [...new Map([...main, ...first].map((p) => [p.url, p])).values()].slice(0, 6) };
    }
    // "Give me the link", right after an answer, means the page of that answer.
    if (recent && saysLink && !/\b(website|site|home|homepage)\b/.test(text)) return { found: "pages", pages: [recent] };
    return saysLink || /\bhome ?page\b/.test(text) ? { found: "pages", pages: [{ title: `${siteName} home page`, url: knowledge.siteUrl }] } : null;
  }
  const questions = /^(questions?|answers?|help)$/;
  if (verb && topic.includes("questions") && topic.every((w) => questions.test(w))) return faq([], pages, knowledge);
  if (topic.some((w) => FAQ_WORD.test(w))) return faq(topic.filter((w) => !FAQ_WORD.test(w) && !questions.test(w)), pages, knowledge);

  const kind = KINDS.find((k) => topic.some((w) => k.key.includes(w)) && topic.every((w) => k.key.includes(w) || k.also.includes(w)));
  if (kind && (direct || kind.nav)) {
    const best = closest(pages.filter((p) => kind.key.some((w) => p.names.includes(w))))[0];
    if (best) return { found: "pages", pages: [link(best, kind.key)] };
  }
  if (!direct || topic.includes("my")) return null;
  const matching = closest(pages.filter((p) => topic.every((w) => holds(p, w)))).slice(0, 3);
  if (matching.length) return { found: "pages", pages: matching.map((p) => link(p, topic)) };
  // Only when a link was clearly asked for. "Do you build landing pages?" is a question about the service.
  const clear = (saysLink && direct) || (verb && /\bpage$/.test(text)) || kind;
  return clear && topic.length <= 4 ? { found: "none", asked: topic.join(" ") } : null;
}

/** Questions listed in the chat when someone asks for the FAQ. */
const SHOWN = 6;
function faq(rest: string[], pages: SitePage[], knowledge: Knowledge): PageReply | null {
  const short = (h: string) => h.replace(/[.:]$/, "");
  const asLink = (p: SitePage): Link => ({
    title: p.faq && !FAQ_NAME.test(p.title) ? `${p.title}: ${short(p.faq.heading)}` : p.title,
    url: p.faq?.anchor ? `${p.url}#${encodeURIComponent(p.faq.anchor)}` : p.url,
  });
  if (rest.length) {
    // "FAQ about Shopify": pages with that name first, otherwise pages with a question that mentions it.
    const asking = (q: string) => rest.every((w) => rawWords(q).some((n) => same(w, n)));
    const named = pages.filter((p) => p.questions.length && rest.every((w) => holds(p, w)));
    const list = named.length ? closest(named) : mostQuestions(pages.filter((p) => p.questions.some(asking)));
    const all = list.flatMap((p) => p.questions);
    return list.length ? { found: "faq", how: "topic", pages: list.slice(0, 3).map(({ title, url }) => ({ title, url })), questions: [...new Set([...all.filter(asking), ...all])].slice(0, 3) } : null;
  }
  const home = (p: SitePage) => (pathOf(p.url) === "/" ? 0 : 1);
  const page = closest(pages.filter((p) => FAQ_NAME.test(`${p.title} | ${readable(p.url)}`)))[0] ?? mostQuestions(pages.filter((p) => p.onlyQuestions))[0];
  if (page) return { found: "faq", how: "page", pages: [asLink(page)], questions: page.questions.slice(0, SHOWN) };
  const section = mostQuestions(pages.filter((p) => p.faq)).sort((a, b) => home(a) - home(b))[0];
  // The first question marks the place better than a heading such as "Questions", a word that can stand anywhere.
  if (section) return { found: "faq", how: "section", pages: [{ ...asLink(section), ...(section.questions[0] && { at: section.questions[0] }) }], heading: short(section.faq!.heading), questions: section.questions.slice(0, SHOWN) };
  const spread = mostQuestions(pages.filter((p) => p.questions.length >= 2)).sort((a, b) => home(a) - home(b)).slice(0, 3);
  return spread.length ? { found: "faq", how: "spread", pages: spread.map(asLink), questions: spread.flatMap((p) => p.questions).slice(0, 3) } : { found: "none", asked: "FAQ" };
}
