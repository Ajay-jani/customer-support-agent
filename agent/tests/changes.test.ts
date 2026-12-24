// Answers come from the website as it is now: never from the agent's own code, and never from yesterday's page.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { AiChain } from "../src/ai.ts";
import { answer } from "../src/answer.ts";
import { ReplyCache } from "../src/cache.ts";
import { Knowledge } from "../src/knowledge.ts";
import { Store } from "../src/limits.ts";
import { wantsOverview } from "../src/overview.ts";
import { changed, facts, openClinic } from "./clinic.ts";

test("when the website changes, the next answer changes with it, also for a remembered question", async () => {
  const clinic = await openClinic();
  try {
    const k = new Knowledge(clinic.config), cache = new ReplyCache(new Store(":memory:").db); let seen = "";
    // Answers with the price it was given, so a wrong passage would show.
    const model = { name: "m", async ask(_s: string, user: string) { seen = user; const [, id, line] = user.match(/\[(E\d+)\][^[]*?(A cleaning costs \S+)/)!; return { answerable: true, answer: `${line}.`, quotes: [{ id, quote: line }] }; } };
    const ask = (q: string) => answer(q, [], k, clinic.config, new AiChain([model]), undefined, { cache });
    await k.refresh();
    assert.match((await ask("how much is a cleaning")).text, new RegExp(facts.price)); assert.match(seen, /Meera Shah|cleaning/);
    clinic.change(); await k.refresh();
    const now = await ask("how much is a cleaning");
    assert.match(now.text, new RegExp(changed.price)); assert.doesNotMatch(seen, new RegExp(`${facts.founder}|${facts.price}`), "nothing old is left");
  } finally { clinic.close(); }
});

test("the agent's code holds no facts of any website", () => {
  for (const dir of ["src", "src/connectors", "widget", "setup"]) for (const f of readdirSync(new URL(`../${dir}/`, import.meta.url)).filter((f) => /\.(ts|js|html)$/.test(f)))
    assert.doesNotMatch(readFileSync(new URL(`../${dir}/${f}`, import.meta.url), "utf8"), /encircle|lampwright|rajkot/i, `${dir}/${f}`);
});

test("a customer who wants to start gets the first step, or at least a person", async () => {
  for (const q of ["how do i start", "how can i start with your company"]) assert.equal(wantsOverview(q), null, q);
  for (const q of ["how do i use this website", "how to start with this site"]) assert.equal(wantsOverview(q), "site", q);
  const clinic = await openClinic();
  try {
    const k = new Knowledge(clinic.config); await k.refresh(); let seen = "";
    const no = (name: string) => ({ name, async ask(_s: string, user: string) { seen = user; return { answerable: false, answer: "", quotes: [] }; } });
    const r = await answer("how do i start", [], k, clinic.config, new AiChain([no("a"), no("b")]));
    assert.match(seen, /Call us, choose a time/, "the first step reaches the AI"); assert.equal(r.kind, "answer"); assert.equal(r.contact, true);
    await answer("braces ke liye kya karna hoga", [], k, clinic.config, new AiChain([no("a"), no("b")])); assert.match(seen, /Latin letters, not in English/);
    await answer("can he come on sunday", [], k, clinic.config, new AiChain([no("a"), no("b")])); assert.doesNotMatch(seen, /Latin letters/);
  } finally { clinic.close(); }
});
