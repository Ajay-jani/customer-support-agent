// npm run test:new-site: asks the real AI everyday questions about a business it has never seen, then changes that
// website and asks again. Uses about 15 free AI calls.
import { AiChain, teamFromEnv } from "../src/ai.ts";
import { answer } from "../src/answer.ts";
import { Knowledge } from "../src/knowledge.ts";
import { openClinic } from "./clinic.ts";

const NEW: [string, RegExp][] = [["who is your team", /Meera Shah/], ["why should i choose you", /8,000|4\.8/], ["how much for cleaning", /₹900/], ["how do i start", /call|time/i], ["kaise shuru kare", /X-ray|call|free/i],
  ["implant me kitna time lagega", /\b3\b.*(haft|week|saptah)/i], ["do you do heart surgery", /^(I don't know|No\b)/]];
const CHANGED: [string, RegExp][] = [["who is your team", /Kiran Patel/], ["how much for cleaning", /₹1,200/], ["implant me kitna time lagega", /\b5\b.*(haft|week|saptah)/i]];

const clinic = await openClinic(), k = new Knowledge(clinic.config), ai = new AiChain(teamFromEnv(), { waitMs: 25_000, budgetMs: 40_000 });
if (!ai.enabled) { console.log("No AI key in .env, so there is nothing to test."); process.exit(1); }
let bad = 0;
async function round(name: string, list: [string, RegExp][]) {
  console.log(name);
  for (let i = 0; i < list.length; i += 3) await Promise.all(list.slice(i, i + 3).map(async ([q, want]) => {
    const { text } = await answer(q, [], k, clinic.config, ai), ok = want.test(text);
    if (!ok) bad++;
    console.log(`${ok ? "PASS" : "FAIL"} ${q}\n     ${text.replace(/\n/g, " / ").slice(0, 160)}`);
  }));
}
await k.refresh(); await round("A new website", NEW);
clinic.change(); await k.refresh(); await round("The same website after its content changed", CHANGED);
clinic.close();
console.log(bad ? `${bad} failed` : "All good"); process.exit(bad ? 1 : 0);
