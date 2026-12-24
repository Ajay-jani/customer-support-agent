// "npm run usage": what the free AI allowance was spent on, and which questions the website should answer but does not.
import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ceiling } from "./budget.ts";
import { ConfigError, loadConfig } from "./config.ts";

let config;
try { config = loadConfig(); } catch (e) { if (!(e instanceof ConfigError)) throw e; console.error(e.message); process.exit(1); }
const file = join(config.dataDir, "agent.db");
if (!existsSync(file)) { console.log("Nothing recorded yet. Start the agent and ask it something."); process.exit(0); }
const db = new DatabaseSync(file, { readOnly: true });
const day = Date.now() - 24 * 3_600_000;
const rows = (sql: string, ...p: (string | number)[]) => { try { return db.prepare(sql).all(...p) as Record<string, any>[]; } catch { return []; } };

console.log(`${config.siteName}, last 24 hours\n\nReplies`);
const names: Record<string, string> = { ai: "worded by AI", quote: "quoted from the site", calculated: "calculated from prices" };
for (const r of rows("SELECT kind, how, model = 'memory' AS remembered, COUNT(*) AS n FROM log WHERE at > ? GROUP BY 1, 2, 3 ORDER BY n DESC", day))
  console.log(`  ${String(r.n).padStart(5)}  ${names[r.how] ?? ({ unknown: "I don't know", busy: "AI was busy, asked to try again", refused: "refused (trick)", chat: "greetings and requests for a person", unavailable: "site content unavailable" } as Record<string, string>)[r.kind] ?? r.kind}${r.remembered ? ", from memory (no AI call)" : ""}`);
console.log("\nAI calls");
for (const r of rows("SELECT model, COUNT(*) AS n, SUM(result = 'used') AS used, SUM(result = 'failed our checks') AS rejected, SUM(result LIKE 'status%' OR result = 'no reply') AS failed FROM ai_calls WHERE at > ? GROUP BY model ORDER BY n DESC", day))
  console.log(`  ${String(r.n).padStart(5)} of ${ceiling(r.model).day}  ${r.model}: ${r.used} used, ${r.rejected} rejected by our checks, ${r.failed} failed`);
for (const r of rows("SELECT * FROM ai_rest WHERE until > ?", Date.now())) console.log(`  resting until ${new Date(r.until).toLocaleString()}: ${r.model} (${String(r.reason).slice(0, 90)})`);
const unanswered = rows("SELECT question, COUNT(*) AS n FROM log WHERE kind = 'unknown' GROUP BY LOWER(question) ORDER BY n DESC, MAX(at) DESC LIMIT 20");
if (unanswered.length) console.log("\nNot answered, last 30 days. Adding these to the website teaches the agent:");
for (const r of unanswered) console.log(`  ${String(r.n).padStart(5)}  ${r.question}`);
