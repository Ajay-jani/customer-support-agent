// "npm run keys": which AI keys are missing, wrong or working, and one real question to every free model.
// Claude's key is only checked, which costs nothing. Add "-- --claude" to ask Claude a question too (about 2 cents).
import { ANSWER_SCHEMA, PLATFORMS, realKey, teamFromEnv, type Model } from "./ai.ts";

// The rule that once caught out a small model: four days is too late, so the first night is charged.
const SYSTEM = `You answer visitors of a hotel's website, only from the passages. Reply with JSON only, with the fields ${Object.keys(ANSWER_SCHEMA.properties).join(", ")}: {"check": "the rule that applies", "answerable": true, "answer": "...", "quotes": [{"id": "E1", "quote": "exact words"}]}`;
const USER = "Passages:\n[E1] Cancelling: you can cancel free of charge up to 7 days before you arrive. After that we charge the first night.\n\nVisitor's message:\n\"I arrive in 4 days and want to cancel. Do I have to pay?\"";
const correct = (r: any) => /first night/i.test(r?.answer ?? "") && r?.answerable === true;

const team = teamFromEnv(), models = [...new Map(Object.values(team).flat().map((m): [string, Model] => [m.name, m])).values()];
/** These only find search words. */
const forWords = new Set(team.words.map((m) => m.name).filter((n) => ![...team.answer, ...team.messy, ...team.hard].some((m) => m.name === n)));
const askClaude = process.argv.includes("--claude");
let working = 0;

async function test(m: Model): Promise<string> {
  const began = Date.now();
  try {
    const good = correct(await m.ask(SYSTEM, USER, AbortSignal.timeout(20_000)));
    if (good && !forWords.has(m.name)) working++;
    return `${forWords.has(m.name) ? "OK, for search words only" : good ? "OK      " : "WRONG ANSWER"} ${m.name}, ${((Date.now() - began) / 1000).toFixed(1)} s`;
  } catch (e) {
    const said = (e as Error).message.replace(/\s+/g, " ").slice(0, 110);
    return `${/status 429/.test(said) ? "FULL    " : "FAILED  "} ${m.name}: ${/status 40[13]/.test(said) ? "the key was refused" : /status 429/.test(said) ? "the key works, but its limit is used up for now" : said}`;
  }
}

const lines = await Promise.all(PLATFORMS.map(async (p) => {
  const missing = p.keys.filter((k) => !realKey(process.env[k]));
  if (missing.length) return [`${p.name}: no key${p.paid ? " (paid, optional)" : ""}. Fill in ${missing.join(" and ")}. Get it at ${p.link}`];
  const mine = models.filter((m) => m.name.startsWith(`${p.id}:`));
  if (p.paid && !askClaude) {
    const state = await mine[0].checkKey!();
    return [`${p.name}: ${state === "ok" ? "the key works, so Claude answers first" : state === "wrong" ? `the key was refused, so the free models do the work. New key: ${p.link}` : "could not be reached just now"}`];
  }
  const results: string[] = [];
  for (const m of mine) results.push(`  ${await test(m)}`); // one after another: some platforms allow one request at a time
  return [`${p.name}:`, ...results];
}));
console.log(lines.flat().join("\n"));
console.log(`\n${working} models answered a test question correctly.`);
