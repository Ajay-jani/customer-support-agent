// Finds the passages that could answer a question, and says how much of the question they cover.
import type { Chunk } from "./documents.ts";
import { buildSynonyms, meaning, plain, sentences, tokenize, withinDistance } from "./text.ts";

export interface Hit { chunk: Chunk; score: number; /** 0-1: share of the question's meaningful words this passage contains. */ coverage: number }


const K1 = 1.2, B = 0.6, TITLE_WEIGHT = 2;

export class SearchIndex {
  private postings = new Map<string, Map<number, number>>();
  private lengths: number[] = [];
  private average = 1;
  private synonyms: Map<string, Set<string>>;
  private titleCounts = new Map<string, number>();
  private titleTotal = 0;
  private expanded = new Map<string, [string, number][]>();
  /** The site's own questions, word for word, to their answers. */
  readonly questions = new Map<string, { text: string; chunk: Chunk }>();
  /** The same questions without their small words. Null: two questions look alike this way, so neither is used. */
  private asked = new Map<string, Chunk | null>();
  readonly chunks: Chunk[];

  constructor(chunks: Chunk[], extraSynonyms: string[][] = []) {
    this.chunks = chunks;
    this.synonyms = buildSynonyms(extraSynonyms);
    const unclear = new Set<string>();
    for (const c of chunks) {
      // An FAQ is a page of its own, or a heading on a page. "How long does it take?" with different answers on different
      // pages is no exact question: it depends on what the visitor is asking about.
      const q = (c.heading || c.title).trim(), key = plain(q), before = this.questions.get(key);
      if (before && before.chunk.text !== c.text && c.heading) { this.questions.delete(key); unclear.add(key); }
      else if (q.endsWith("?") && c.text.length <= (c.heading ? 700 : 420) && !before && !unclear.has(key)) this.questions.set(key, { text: q, chunk: c });
      const add = (words: string[], weight: number) => {
        for (const w of words) {
          let list = this.postings.get(w);
          if (!list) this.postings.set(w, (list = new Map()));
          list.set(c.id, (list.get(c.id) ?? 0) + weight);
        }
      };
      const body = tokenize(c.text);
      add(tokenize(`${c.title} ${c.heading}`), TITLE_WEIGHT);
      add(body, 1);
      this.lengths[c.id] = body.length;
    }
    for (const { text, chunk } of this.questions.values()) {
      const m = meaning(text);
      if (m) this.asked.set(m, this.asked.has(m) && this.asked.get(m)?.text !== chunk.text ? null : chunk);
    }
    const titles = new Set(chunks.map((c) => c.title));
    this.titleTotal = titles.size;
    for (const t of titles) for (const w of new Set(tokenize(t))) this.titleCounts.set(w, (this.titleCounts.get(w) ?? 0) + 1);
    if (chunks.length) this.average = this.lengths.reduce((a, b) => a + b, 0) / chunks.length || 1;
  }

  /** The site's own answer, if the visitor asks one of its own questions, also when worded a little differently. */
  ownAnswer(question: string): Chunk | undefined { return this.questions.get(plain(question))?.chunk ?? this.asked.get(meaning(question)) ?? undefined; }

  /** An FAQ that asks the same, or a page named after the subject, goes before a passage that only mentions it. */
  private aboutThis(words: string[], c: Chunk): number {
    const matches = (name: string) => { const own = [...new Set(tokenize(name))]; return own.length > 0 && own.filter((w) => words.includes(w)).length / own.length >= 0.6; };
    return (c.heading.trim().endsWith("?") && matches(c.heading)) || matches(c.title) ? 1.15 : 1;
  }

  /** In how many passages a word stands. */
  uses(word: string) { return this.postings.get(word)?.size ?? 0; }
  has(word: string) { return this.postings.has(word); }

  private idf(word: string) {
    const n = this.postings.get(word)?.size ?? 0;
    return Math.log(1 + (this.chunks.length - n + 0.5) / (n + 0.5));
  }

  /** The word itself, then words that mean the same, then - only if the site never uses the word - likely spellings. */
  private expand(word: string): [string, number][] {
    let known = this.expanded.get(word);
    if (!known) {
      if (this.expanded.size > 2000) this.expanded.clear();
      this.expanded.set(word, (known = this.findForms(word)));
    }
    return known;
  }

  private findForms(word: string): [string, number][] {
    const out: [string, number][] = [];
    if (this.has(word)) out.push([word, 1]);
    for (const s of this.synonyms.get(word) ?? []) if (this.has(s)) out.push([s, 0.7]);
    if (!out.length && word.length >= 5 && !/\d/.test(word)) {
      const max = word.length >= 8 ? 2 : 1;
      // The first letter is almost never the typo; requiring it avoids "parts" matching "carts".
      for (const w of this.postings.keys()) if (w[0] === word[0] && w.length >= 4 && withinDistance(word, w, max)) out.push([w, 0.8]);
    }
    return out;
  }

  /** 0-1: how much of these words a piece of text contains, counting synonyms and likely spellings. */
  coverage(words: string[], text: string): number {
    if (!words.length) return 1;
    const own = new Set(tokenize(text));
    return words.reduce((sum, w) => sum + (own.has(w) ? 1 : Math.max(0, ...this.expand(w).map(([o, s]) => (own.has(o) ? s : 0)))), 0) / words.length;
  }

  /** Words from the question that name one particular thing on the site ("Kulfi", "Heron"), judged by appearing in only a few titles. */
  namesIn(words: string[]): string[] {
    return words.filter((w) => { const n = this.titleCounts.get(w) ?? 0; return n > 0 && n <= Math.max(1, this.titleTotal * 0.05); });
  }

  /** Words that sit together in one sentence mean more than the same words scattered over a page:
   *  "Delivery is free" answers "is delivery free?", but "...of delivery. We replace it free" does not. */
  private togetherness(words: string[], c: Chunk): number {
    return Math.max(0, ...sentences(c.text).map((s) => this.coverage(words, `${c.title} ${c.heading} ${s}`)));
  }

  search(query: string, limit = 8): Hit[] {
    // Comparing spellings with the whole vocabulary is the slow part. A real question has a few unknown words, not dozens.
    let unknown = 0;
    const words = [...new Set(tokenize(query))].slice(0, 40).filter((w) => this.has(w) || this.synonyms.has(w) || ++unknown <= 8);
    if (!words.length) return [];
    const scores = new Map<number, { score: number; covered: number }>();
    let total = 0;
    for (const word of words) {
      const options = this.expand(word);
      // A word the site never uses is the strongest sign that the site does not answer the question.
      const weight = options.length ? Math.max(...options.map(([w]) => this.idf(w))) : this.idf("");
      total += weight;
      const best = new Map<number, [number, number]>();
      for (const [term, strength] of options) {
        const idf = this.idf(term);
        for (const [id, tf] of this.postings.get(term)!) {
          const s = strength * idf * ((tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * this.lengths[id]) / this.average)));
          const old = best.get(id) ?? [0, 0];
          best.set(id, [Math.max(old[0], s), Math.max(old[1], strength)]);
        }
      }
      for (const [id, [s, strength]] of best) {
        const entry = scores.get(id) ?? { score: 0, covered: 0 };
        entry.score += s;
        entry.covered += weight * strength;
        scores.set(id, entry);
      }
    }
    return [...scores]
      .map(([id, s]) => ({ chunk: this.chunks[id], score: s.score * (0.4 + 0.6 * (s.covered / total)), coverage: s.covered / total }))
      .sort((a, b) => b.score - a.score || a.chunk.id - b.chunk.id)
      .slice(0, limit * 3)
      .map((h) => ({ ...h, score: h.score * (0.3 + 0.7 * this.togetherness(words, h.chunk) ** 2) * this.aboutThis(words, h.chunk) }))
      .sort((a, b) => b.score - a.score || a.chunk.id - b.chunk.id)
      .slice(0, limit);
  }
}
