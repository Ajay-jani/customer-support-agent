// Turning text into comparable words. Used for both the site's content and the visitor's question,
// so the two always go through exactly the same steps.

const STOPWORDS = new Set(
  `a an the and or but if so as at by for from in into of on onto to with without about than then there here this that these those
  is am are was were be been being do does did doing done have has had having can could will would shall should may might must
  i me my mine we us our ours you your yours he him his she her hers it its they them their theirs who whom whose which what when where why how
  please tell want wants need needs know like get got give let any some just also too very really much many more most
  hi hello hey thanks thank ok okay yes no not dont doesnt cant im ive id youre whats hows theres someone anyone something anything
  come comes came now sell sells offer offers provide bring out under over right
  long happen happens thing things way sort kind use using s t d ll ve re m u ur r pls plz
  aapka aapki apka apki aap hai kaha kahan
  है हैं क्या का की के में से को और या पर मैं आप हम कब कैसे कहाँ कितना कितने कितनी मुझे`.split(/\s+/),
);

// Words customers and websites use for the same thing. A match through this list counts for less than an exact match.
const SYNONYMS: string[][] = [
  ["return", "refund", "exchange"],
  ["shipping", "delivery", "deliver", "dispatch", "courier", "postage", "arrive"],
  ["price", "cost", "charge", "fee"],
  ["pay", "payment"],
  ["warranty", "guarantee", "cover"],
  ["broken", "damaged", "faulty", "defective", "cracked", "smashed", "breaks"],
  ["repair", "fix", "mend"],
  ["phone", "telephone", "call"],
  ["contact", "reach", "support"],
  ["hours", "open", "opening", "timing", "timings"],
  ["buy", "order", "purchase"],
  ["discount", "coupon", "promo", "voucher", "off"],
  ["size", "dimension", "height", "width"],
  ["height", "tall", "high"],
  ["width", "wide", "across", "diameter"],
  ["colour", "color"],
  ["abroad", "international", "overseas", "worldwide", "outside", "countries"],
  ["weight", "weigh", "heavy"],
  ["clean", "wash", "wipe"],
  ["wifi", "internet"],
  ["available", "stock"],
  ["deposit", "upfront", "advance"],
  ["town", "city", "village"],
  ["job", "career", "vacancy", "hiring"],
  ["cancel", "cancellation"],
  ["kid", "child", "children"],
  ["accessible", "wheelchair", "disabled"],
  ["pet", "dog", "cat"],
  ["parking", "park", "car"],
  ["breakfast", "meal", "food"],
  ["office", "located", "location", "headquarters"],
];

/** Light English stemming. It only has to be consistent, not produce real words. Other scripts pass through unchanged. */
export function stem(word: string): string {
  if (!/^[a-z]+$/.test(word) || word.length < 4) return word;
  let w = word;
  if (w.endsWith("ies") && w.length > 4) w = w.slice(0, -3) + "y";
  else if (w.endsWith("sses") || w.endsWith("shes") || w.endsWith("ches") || w.endsWith("xes")) w = w.slice(0, -2);
  else if (w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is")) w = w.slice(0, -1);
  const undouble = (x: string) => (/([bdfgmnprt])\1$/.test(x) ? x.slice(0, -1) : x);
  if (w.endsWith("ing") && w.length > 5) w = undouble(w.slice(0, -3));
  else if (w.endsWith("ied") && w.length > 4) w = w.slice(0, -3) + "y";
  else if (w.endsWith("ed") && w.length > 4) w = undouble(w.slice(0, -2));
  else if (w.endsWith("able") && w.length > 6) w = undouble(w.slice(0, -4));
  if (w.endsWith("e") && w.length > 4) w = w.slice(0, -1);
  return w;
}

// Chinese, Japanese and Thai do not put spaces between words, so they need a real word splitter.
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });

export function rawWords(text: string): string[] {
  const clean = text.normalize("NFKC").toLowerCase().replace(/['’]/g, "").replace(/(\d)[,\u00a0 ](?=\d{2,3}(\D|$|[, ]))/g, "$1");
  if (NO_SPACES.test(clean)) return [...segmenter.segment(clean)].filter((s) => s.isWordLike).map((s) => s.segment);
  return clean.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
}

// Two-word ways of saying one thing, joined before the words are looked at one by one.
const PHRASES: [RegExp, string][] = [
  [/\b(?:send|sent|sending|give|giving|bring|take|taking)\b((?: \w+){0,3}?) back\b/g, "return$1"],
  [/\bmoney back\b/g, "refund"],
  [/\bwhat time\b/g, " "],
  [/\bwhere (?:is|are) (?:your |ur |the )?(?:company|business|team|you guys)\b(?: (?:located|based))?/g, "office"],
  [/\bhow much\b(?= (?:is|are|does|do|for|will)\b)/g, "price"],
];

export function tokenize(text: string): string[] {
  let t = text.toLowerCase();
  for (const [from, to] of PHRASES) t = t.replace(from, to);
  return rawWords(t).filter((w) => !STOPWORDS.has(w)).map(stem);
}

export function buildSynonyms(extra: string[][] = []): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const group of [...SYNONYMS, ...extra]) {
    const stems = group.map((w) => stem(w.toLowerCase()));
    for (const s of stems) {
      const set = map.get(s) ?? new Set<string>();
      stems.forEach((o) => o !== s && set.add(o));
      map.set(s, set);
    }
  }
  return map;
}

/** One written number to its value, whichever way round the site writes thousands and decimals: 1,25,000.00  1.299,00  12,99 */
function toNumber(raw: string): number {
  const dot = raw.lastIndexOf("."), comma = raw.lastIndexOf(",");
  let decimal = "";
  if (dot >= 0 && comma >= 0) decimal = dot > comma ? "." : ",";
  else if (comma >= 0) decimal = /^\d+,\d{1,2}$/.test(raw) ? "," : "";
  else if (dot >= 0) decimal = raw.indexOf(".") === dot ? "." : "";
  const plainNumber = [...raw].filter((c) => /\d/.test(c) || c === decimal).join("").replace(",", ".");
  return Number(plainNumber);
}
const WRITTEN = /\d+(?:[.,]\d+)*/g;

/** Every number in a text in one form: "₹4,900.00" and "4900" are the same number. */
export const numbersIn = (text: string): string[] => (text.normalize("NFKC").match(WRITTEN) ?? []).map((n) => String(toNumber(n)));

const UNITS = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
/** Numbers written as digits or as words. "One" is left out: it is usually not a number ("the blue one"). */
export function allNumbersIn(text: string): string[] {
  const out = numbersIn(text);
  for (const [, tens, unit, single] of text.toLowerCase().matchAll(new RegExp(`\\b(?:(${TENS.join("|")})(?:[- ](${UNITS.slice(1, 10).join("|")}))?|(${UNITS.slice(2).join("|")}|hundred|thousand|lakh|dozen))\\b`, "g"))) {
    if (tens) out.push(String((TENS.indexOf(tens) + 2) * 10 + (unit ? UNITS.indexOf(unit) : 0)));
    else out.push(String({ hundred: 100, thousand: 1000, lakh: 100000, dozen: 12 }[single] ?? UNITS.indexOf(single)));
  }
  return out;
}

export function parsePrice(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (value == null) return null;
  const found = String(value).normalize("NFKC").match(WRITTEN) ?? [];
  // "1,200 - 1,500" has two numbers, so there is no single price. "4.900" is 4900 in Germany and 4.9 elsewhere: do not guess.
  if (found.length !== 1 || /^\d{1,3}\.\d{3}$/.test(found[0])) return null;
  return toNumber(found[0]);
}

// Small words that change what is asked: "how long" is not "how much", and "can I" is not "do I have to".
const TELLING = new Set("who whom whose which what when where why how long much many more most no not dont doesnt cant without before after under over than about must should my from".split(" "));
/** What a question asks, without its small words: the same for "Who owns the code?" and "who owns your code". "" if too short to be sure. */
export function meaning(question: string): string {
  const kept = rawWords(question.toLowerCase().replace(/\b(have|need|has) to\b/g, "must")).filter((w) => TELLING.has(w) || !STOPWORDS.has(w));
  return kept.filter((w) => !TELLING.has(w)).length < 2 ? "" : kept.map((w) => (TELLING.has(w) ? w : stem(w))).join(" ");
}

export const sentences = (text: string): string[] =>
  text.split(/\n+|(?<=[.!?。？！])\s+(?=[\p{Lu}\p{N}"“₹$€£]|\p{Lo})/u).map((s) => s.trim()).filter(Boolean);

/** Same words in the same order, ignoring case, spacing, quotes and punctuation. Used to check a quotation. */
export const plain = (text: string): string => rawWords(text).join(" ");

export function withinDistance(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false;
  let before: number[] = [], prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      // Two swapped letters ("retrun") are one slip, not two.
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
      best = Math.min(best, row[j]);
    }
    if (best > max) return false;
    before = prev;
    prev = row;
  }
  return prev[b.length] <= max;
}
