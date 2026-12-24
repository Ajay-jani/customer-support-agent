// "npm run check": reads every source once and shows what the agent would know, before anyone sees the chat.
import { modelsFromEnv } from "./ai.ts";
import { ConfigError, loadConfig } from "./config.ts";
import { loadSource } from "./connectors/index.ts";
import { toChunks } from "./documents.ts";

let config;
try { config = loadConfig(); } catch (e) { if (!(e instanceof ConfigError)) throw e; console.error(e.message); process.exit(1); }
let failed = false;
for (const [i, source] of config.sources.entries()) {
  console.log(`\nSource ${i + 1}: ${source.type}`);
  try {
    const { docs, notes } = await loadSource(source, config.siteUrl);
    const chunks = toChunks(docs);
    console.log(`  ${docs.length} documents, ${chunks.length} passages`);
    for (const c of chunks.filter((_, n) => n % Math.ceil(chunks.length / 3) === 0)) console.log(`  e.g. "${[c.title, c.heading].filter(Boolean).join(" / ")}" -> ${c.url}\n       ${c.text.replace(/\n/g, " / ").slice(0, 110)}`);
    for (const n of notes) console.log(`  NOTE ${n}`);
    if (!docs.length) failed = true;
  } catch (e) { failed = true; console.log(`  FAILED ${(e as Error).message || (e as any).code}`); }
}
console.log(`\nAI models with a key: ${modelsFromEnv().map((m) => m.name).join(", ") || "none. The agent will quote the site directly."}`);
process.exit(failed ? 1 : 0);
