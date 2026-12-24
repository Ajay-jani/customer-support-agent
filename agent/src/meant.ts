// What customers mean by everyday questions. "Who is your team?" shares no word with "Founders: ... About 50 people",
// so this adds a second search in the words a website would use. It only finds passages; it never answers.
/** Someone who is ready to become a customer. */
export const STARTS = /\bhow (do|can|to|should) (i |we )?(start|begin|get started|work with you|hire you|proceed)\b|^(what (is|are) )?(the |your )?(first|next) steps?\b|\b(kaise (start|shuru)|(start|shuru) kaise)/i;

const KINDS: [RegExp, string][] = [
  [/\b(who (is|are|r) (you|u|your|ur|the)( guys)?( team| people| founders?| owner| boss| ceo)?|(your|ur) (team|staff|employees|people)|founders?|owner|ceo|how (big|many people))\b/i, "founders founded by about us number of people company profile"],
  [/\bwhy\b.*\b(choose|hire|pick|trust|you|u|your company)\b|\b(better than|what makes you|are you good|can i trust|reviews?|rating)\b/i, "about us in numbers projects customers client retention reviews award"],
  [/\b(technolog(y|ies)|tech stack|framework|programming|platforms?|tools) (do|does|you|u|are|used)\b|\b(which|what) (technolog|tech|stack|framework|language|platform)/i, "which technologies do you use"],
  [STARTS, "how to start first step first visit first call free call book appointment how we work"],
  [/\bhow (long|soon|fast|many (days|weeks|months))\b|\bkitn[aeiy]+ (time|din|samay|mahin[ae]|hafte)\b|\b(timeline|turnaround|kab tak)\b/i, "how long does it take weeks days"],
  [/\bhow much\b.*\b(cost|charge|pay|price|is|for)\b|\b(price|pricing|cost|costs|budget|quote|charges|rates?)\b|\bkitn[aeiy]+ (paisa|paise|rupay|rupees|kharch[ae]?|ka|ki|me|mein)\b|\b(kharcha|daam|kimat|keemat)\b/i, "what does it cost price depends plan"],
  [/\b(data|information|details)\b.*\b(safe|secure|private|protected)\b|\b(safe|secure)\b.*\bdata\b/i, "is our data safe privacy security who can see"],
];

/** Hindi and Gujarati in Latin letters, the way customers type it. Only words that decide what is being asked. */
const HINGLISH: Record<string, string> = {
  banane: "build develop", banana: "build develop", banwana: "build develop", banvana: "build develop", banate: "build develop", banva: "build develop", banvani: "build develop", banwani: "build develop", banavvi: "build develop", banavvu: "build develop", banavva: "build develop",
  time: "time", samay: "time", din: "days", kharcha: "cost", kharch: "cost", paisa: "price", paise: "price", kimat: "price", keemat: "price", daam: "price",
  wapas: "return", vapas: "return", paisawapas: "refund", dukan: "store", dukaan: "store", pata: "address", kharab: "damaged", toota: "broken", tuta: "broken",
  tapas: "check", jaanch: "check", janch: "check", dhimi: "slow", dheemi: "slow", dheere: "slow",
  kaam: "work services", naukri: "jobs careers", madad: "help support", bhejna: "send delivery", milega: "get available", samaan: "products",
};
const SPOKEN = /\b(kya|hai|shuru|kare|karen|karu|karein|kitn[aeiy]+|kaise|kab|kaun|kahan?|chahiye|kar(na|ni|ne|te|ti|do|vu|vana|vani|vavi|wana|wani)|ban(ane|wana|vana|vani|wani|ate|avv[aiu])|muje|meri|mera|mere|uski|uska|lagse|joie|milega|mein|kaam|mujhe|aap(ka|ki|ke)?|lagega|lagta|hoga|che|ketl[aoiu]|kem|shu)\b/i;

/** Hindi or Gujarati typed in Latin letters. */
export const isSpoken = (question: string) => SPOKEN.test(question);

/** The question in the site's own kind of words, or null when it is already clear. */
export function meant(question: string): string | null {
  const spoken = SPOKEN.test(question) ? question.toLowerCase().match(/[a-z]+/g)!.filter((w) => !SPOKEN.test(w) || HINGLISH[w]).map((w) => HINGLISH[w] ?? (w.length > 3 ? w : "")).filter(Boolean).join(" ") : "";
  const kinds = KINDS.filter(([when]) => when.test(question)).slice(0, 2).map(([, words]) => words);
  if (!kinds.length && !spoken) return null;
  // Keep the subject: "how long for a website" must not become "how long" for anything.
  return [...kinds, spoken || question].join(" ").trim();
}
