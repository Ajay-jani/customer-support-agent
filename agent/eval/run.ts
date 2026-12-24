// Asks every test question and marks the reply: right facts present, wrong facts absent, right page linked.
// Usage: npm run eval -- examples/lampwright-sqlite.json eval/lampwright.json [--no-ai] [--verbose]
import { readFileSync } from "node:fs";
import { AiChain, teamFromEnv } from "../src/ai.ts";
import { Budget } from "../src/budget.ts";
import { Vectors } from "../src/vectors.ts";
import { Store } from "../src/limits.ts";
import { answer, type Reply } from "../src/answer.ts";
import { loadConfig } from "../src/config.ts";
import { Knowledge } from "../src/knowledge.ts";

export interface Question { q: string; expect: "answer" | "unknown"; must?: string[]; mustNot?: string[]; url?: string }

/** `anyUrl`: the same content lives at other addresses on another platform, so only require that a source is linked. */
export function mark(t: Question, r: Reply, anyUrl = false): string | null {
  if (r.kind !== t.expect) return `expected ${t.expect}, got ${r.kind}`;
  if (t.expect === "unknown") return /I don't know(?! yet)/.test(r.text) && r.contact ? null : `did not say "I don't know" with a contact`;
  // "Two years" and "2-year" are as right as "2 years".
  const text = `${r.text} ${r.text.replace(/(\d)-(year|month|week|day|hour|night)s?\b/g, "$1 $2s")} ${r.text.toLowerCase().replace(/\b(two|three|four|five|six|seven|eight|ten|thirty)\b/g, (w) => String(({ two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, ten: 10, thirty: 30 } as Record<string, number>)[w]))}`;
  for (const m of t.must ?? []) if (!new RegExp(m, "i").test(text)) return `missing "${m}"`;
  for (const m of t.mustNot ?? []) if (new RegExp(m, "i").test(r.text)) return `contains wrong "${m}"`;
  if (anyUrl && !r.sources.length) return "no source linked";
  if (!anyUrl && t.url && !r.sources.some((s) => s.url.includes(t.url!))) return `source ${t.url} not linked`;
  return null;
}

if (import.meta.main) {
  const files = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const verbose = process.argv.includes("--verbose");
  const config = loadConfig(files[0] ?? "examples/lampwright-sqlite.json");
  const { questions } = JSON.parse(readFileSync(files[1] ?? "eval/lampwright.json", "utf8")) as { questions: Question[] };
  const ai = new AiChain(process.argv.includes("--no-ai") ? [] : teamFromEnv(), { waitMs: 12_000, budget: new Budget(process.argv.includes("--no-ai") ? undefined : new Store(config.dataDir).db), ...(verbose && { log: console.log }) });
  const knowledge = new Knowledge(config);
  await knowledge.refresh(console.error);
  if (config.vectors && !process.argv.includes("--no-vectors")) await knowledge.useVectors(await Vectors.load(new Store(config.dataDir).db, config.dataDir, console.error));
  console.log(`${config.siteName}: ${knowledge.docs.length} documents. AI: ${ai.models.map((m) => m.name).join(", ") || "none"}`);
  let right = 0;
  const wrongAnswers: string[] = [];
  for (const t of questions) {
    // Free plans allow a limited number of calls a minute. Wait for the first model instead of measuring the backups.
    while (ai.enabled && !process.argv.includes("--no-wait") && !ai.budget.available(ai.models[0].name) && ai.budget.waitable(ai.models[0].name)) await new Promise((r) => setTimeout(r, 1000));
    const r = await answer(t.q, [], knowledge, config, ai, verbose ? console.log : undefined);
    const problem = mark(t, r);
    if (!problem) right++;
    else if (r.kind === "answer") wrongAnswers.push(t.q);
    console.log(`${problem ? "WRONG" : "ok   "} ${t.q}${problem ? `  <- ${problem}` : ""}`);
    if (verbose || problem) console.log(`        [${r.kind}${r.how ? `/${r.how}` : ""}${r.model ? ` ${r.model}` : ""}] ${r.text.replace(/\n/g, " / ").slice(0, 300)}  ${r.sources.map((s) => s.url).join(" ")}`);
  }
  console.log(`\n${right} of ${questions.length} correct, ${wrongAnswers.length} wrong answers, the rest "I don't know"`);
  process.exit(right / questions.length >= 0.8 ? 0 : 1);
}
