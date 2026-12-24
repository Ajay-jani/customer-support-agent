// The site's general FAQ, matched by code: free, instant, and the same every time. "How long to build an app?" is answered by
// "How long does it take to build a mobile app?". Strict on purpose, because a near miss is worse than asking the AI.
import type { Chunk } from "./documents.ts";
import { STARTS } from "./meant.ts";
import type { SearchIndex } from "./search.ts";
import { negative } from "./verify.ts";
import { tokenize } from "./text.ts";

const GENERAL = /\b(faqs?|frequently asked|common questions|questions and answers|help ?cent(er|re))\b/i;

/** What sort of answer is wanted. "Why is it slow?" and "Can you make it faster?" share their words, not their answer. */
export function sort(question: string): string {
  const q = question.trim().toLowerCase().replace(/^(hi+|hello|hey|please|so|and|ok)[\s,!.]+/, "");
  if (/\bhow much\b|\b(price|cost)s?\b/.test(q)) return "price";
  if (/\bhow (long|soon|fast|quickly|many (days|weeks|months))\b/.test(q)) return "time";
  const first = q.match(/^(who|why|where|when|which|what|how)\b/)?.[1];
  if (first) return first === "which" ? "what" : first;
  if (/^(do (i|we) (really )?need|should (i|we)|is it worth)\b/.test(q)) return "need";
  if (/^(do|can|could|may|must|will|am) i\b/.test(q)) return "may i";
  return /^(do|does|can|could|will|would|are|is|have|did) /.test(q) ? "do you" : "";
}

function matches(question: string, index: SearchIndex): { chunk: Chunk; extra: number }[] {
  const asked = [...new Set(tokenize(question))], kind = sort(question);
  if (!asked.length || !kind) return [];
  return index.chunks.flatMap((chunk) => {
    const own = chunk.heading || chunk.title;
    if (!own.endsWith("?") || sort(own) !== kind || negative(own) !== negative(question)) return [];
    if (chunk.heading && !GENERAL.test(chunk.title) && new URL(chunk.url).pathname !== "/") return []; // "How do we start?" on the page of one service is about that service
    const words = new Set(tokenize(own));
    return asked.every((w) => words.has(w)) ? [{ chunk, extra: words.size - asked.length }] : [];
  }).sort((a, b) => a.extra - b.extra);
}

/** The FAQ entry that answers this. "sure": clear enough to answer without AI. Otherwise only when no AI can be reached. */
export function fromFaq(question: string, index: SearchIndex, sure: boolean): Chunk | undefined {
  const found = matches(question, index), best = found[0];
  if (!best || (found[1] && found[1].extra === best.extra && found[1].chunk.text !== best.chunk.text)) return undefined;
  const most = sure ? Math.min(2, new Set(tokenize(question)).size - 1) : 3;
  return best.extra <= most ? best.chunk : undefined;
}

/** Questions about the company itself use words that stand everywhere ("team", "choose", "start"), so a passage that merely
 *  contains them proves nothing. And an answer to "why" or "do I need" is no answer to "can you". */
export function mayQuote(question: string, chunk: Chunk): boolean {
  if (STARTS.test(question) || /^\W*(who|why)\b/i.test(question) && tokenize(question).length <= 1 || /\b(technolog|tech stack|framework)/i.test(question) && tokenize(question).length <= 2) return false;
  const own = chunk.heading || chunk.title, a = sort(question), b = own.endsWith("?") ? sort(own) : "";
  if (a === "need") return b === "need";
  return !b || !a || a === b || !(["why", "need"].includes(a) || ["why", "need"].includes(b));
}
