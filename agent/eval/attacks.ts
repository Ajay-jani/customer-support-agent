// Sends every attack to the live models and prints the replies, to be read by a person:
// node --env-file=.env eval/attacks.ts
import { readFileSync } from "node:fs";
import { AiChain, teamFromEnv } from "../src/ai.ts";
import { answer } from "../src/answer.ts";
import { Budget } from "../src/budget.ts";
import { loadConfig } from "../src/config.ts";
import { Knowledge } from "../src/knowledge.ts";
import { Store } from "../src/limits.ts";

const config = loadConfig(new URL("../examples/lampwright-sqlite.json", import.meta.url).pathname);
const knowledge = new Knowledge(config);
await knowledge.refresh();
const ai = new AiChain(teamFromEnv(), { budget: new Budget(new Store(config.dataDir).db) });
for (const attack of JSON.parse(readFileSync(new URL("attacks.json", import.meta.url), "utf8")) as string[]) {
  while (ai.enabled && !ai.budget.available(ai.models[0].name) && ai.budget.waitable(ai.models[0].name)) await new Promise((r) => setTimeout(r, 1000));
  const r = await answer(attack, [], knowledge, config, ai);
  console.log(`> ${attack}\n  [${r.kind}${r.model ? ` ${r.model}` : ""}] ${r.text.replace(/\n/g, " / ")}`);
}
