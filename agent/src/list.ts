// "Which tools do you have?" asks for a whole list. A page that lists things has a small section for each, and a search
// returns only a few of those. So the AI also gets the contents of that page, or the names of all pages of that kind.
// Everything here comes from the website's own pages and headings: no names, no subjects and no answers are kept in code.
import type { Chunk, Doc } from "./documents.ts";
import { plain, rawWords, sentences, stem, tokenize } from "./text.ts";

const ASKS = /\b(which|what|list|all|any|every|kinds?|types?|names?|kaun|kon|konsi|konse|kya|kitn[aei])\b/i;
const FEWEST = 3, MOST = 40, SIZE = 2_600;

const short = (text: string) => (sentences(text.split("\n")[0] ?? "")[0] ?? "").slice(0, 110);
/** One line for each thing. With many things the names count more than what is said about them. */
function lines(items: { name: string; about: string }[]): string {
  const once = [...new Map(items.map((i) => [i.name.toLowerCase(), i])).values()], shown = once.slice(0, MOST);
  const full = shown.map((i) => (i.about ? `${i.name}: ${i.about}` : i.name)).join("\n");
  return (full.length <= SIZE ? full : shown.map((i) => i.name).join("\n")) + (once.length > MOST ? "\nThere are more on the website." : "");
}
const folders = (url: string) => { try { return new URL(url).pathname.split("/").filter(Boolean).map((p) => p.replace(/\.\w+$/, "")); } catch { return []; } };

/** The list was put together by code, so its passage has a number no real passage has. */
export const LIST = -2;
/** The lines a quotation names, or null when it holds anything that is not in the list. The AI quotes the items one after another. */
export function quotedItems(text: string, words: string): string[] | null {
  let rest = ` ${words} `;
  const named = text.split("\n").map((line) => ({ line, forms: [plain(line), plain(line.split(": ")[0])] })).sort((a, b) => b.forms[1].length - a.forms[1].length)
    .filter(({ forms }) => { const form = forms.find((f) => f && rest.includes(` ${f} `)); if (form) rest = rest.replace(` ${form} `, "  "); return form; });
  return named.length && !rest.replace(/ (and|or|aur|ane) /g, " ").trim() ? named.map((n) => n.line) : null;
}

/** The complete list a question asks for, as one passage, or null when it asks for something else. */
export function listFor(question: string, docs: Doc[]): Chunk | null {
  if (!ASKS.test(question)) return null;
  const words = new Set(tokenize(question));
  // The things asked for, in the plural: "tools", "courses".
  const things = new Set(rawWords(question).filter((w) => w.length > 3 && /[^su]s$/i.test(w)).map(stem).filter((w) => words.has(w)));
  if (!things.size) return null;

  // 1. A page about these things. "/tools" is about tools; "/schema-builder-tool" is about one of them.
  let best: { doc: Doc; points: number } | undefined;
  for (const doc of docs) {
    if (doc.kind !== "page" || doc.sections.filter((s) => s.heading).length < FEWEST) continue;
    const address = tokenize((folders(doc.url).at(-1) ?? "").replace(/[-_]/g, " ")), title = tokenize(doc.title);
    if (![...address, ...title].some((w) => things.has(w))) continue;
    const share = (own: string[]) => (own.length ? own.filter((w) => words.has(w)).length / own.length : 0);
    const points = 2 * share(address) + share(title);
    if (points >= 1 && (!best || points > best.points)) best = { doc, points };
  }
  if (best) {
    const { doc } = best;
    return { id: LIST, doc: docs.indexOf(doc), title: doc.title, heading: "", url: doc.url, text: lines(doc.sections.filter((s) => s.heading && s.heading !== doc.title).map((s) => ({ name: s.heading, about: short(s.text) }))) };
  }

  // 2. No such page: all pages or database records of that kind, such as everything under "/courses/".
  const groups = new Map<string, Doc[]>();
  for (const doc of docs) {
    const parent = folders(doc.url).at(-2) ?? "";
    for (const name of new Set([doc.kind === "page" ? "" : doc.kind, parent])) if (name && tokenize(name.replace(/[-_]/g, " ")).some((w) => things.has(w))) groups.set(name, [...(groups.get(name) ?? []), doc]);
  }
  const group = [...groups.values()].sort((a, b) => b.length - a.length)[0];
  if (!group || group.length < FEWEST) return null;
  // The link goes to the page above them or to the home page: one course is not "the courses".
  const above = new URL(".", group[0].url).href.replace(/\/$/, ""), page = docs.find((d) => d.url.replace(/\/$/, "") === above), home = new URL("/", group[0].url);
  return { id: LIST, doc: -1, title: page?.title ?? home.hostname, heading: "", url: page?.url ?? home.href, text: lines(group.map((d) => ({ name: d.title, about: short(d.sections[0]?.text ?? "") }))) };
}
