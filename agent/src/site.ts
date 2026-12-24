// One website served by this agent: its content, its limits, its conversations. Nothing here is shared with other websites.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { AiChain } from "./ai.ts";
import { answer, PROMPT_VERSION, type Reply, type Turn } from "./answer.ts";
import { ReplyCache } from "./cache.ts";
import type { Config } from "./config.ts";
import { redact } from "./guard.ts";
import { Knowledge } from "./knowledge.ts";
import { Store } from "./limits.ts";
import { Vectors } from "./vectors.ts";

const SESSION_MS = 30 * 60_000;
const MAX_SESSIONS = 5000;
export const contentFile = (dataDir: string) => join(dataDir, "content.json");

export class Site {
  config: Config;
  readonly store: Store;
  readonly knowledge: Knowledge;
  private cache: ReplyCache;
  private ai: AiChain;
  private log: (line: string) => void;
  private lastSaid = "";
  // The conversation is kept here, not taken from the browser: a visitor could otherwise invent things the agent "said".
  private sessions = new Map<string, { turns: Turn[]; at: number }>();
  private closed = false;

  constructor(config: Config, ai: (store: Store) => AiChain, log: (line: string) => void, store?: Store) {
    this.config = config;
    if (config.dataDir !== ":memory:") mkdirSync(config.dataDir, { recursive: true });
    this.store = store ?? new Store(config.dataDir);
    this.cache = new ReplyCache(this.store.db);
    this.knowledge = new Knowledge(config, config.dataDir === ":memory:" ? undefined : contentFile(config.dataDir));
    this.ai = ai(this.store);
    this.log = log;
    this.store.cleanUp();
  }

  /** `modelDir`: where the search model is kept, or null to search by words only. */
  async open(modelDir: string | null) {
    await this.knowledge.refresh(this.log);
    if (this.closed) return;
    this.knowledge.keepFresh(this.log);
    this.searchByMeaning(modelDir);
  }

  /** In the background: visitors are served by word search until it is ready. */
  searchByMeaning(modelDir: string | null) {
    if (modelDir) void Vectors.load(this.store.db, modelDir, this.log).then((v) => (this.closed ? undefined : this.knowledge.useVectors(v)))
      .then(() => this.knowledge.vectors?.ready && this.log("search by meaning is ready"))
      .catch((e) => this.closed || this.log(`search by meaning is off: ${e.message}`));
  }

  private allowAi(from: string): boolean {
    const verdict = this.store.aiAllowed(from, this.config.limits);
    const said = `${verdict} ${new Date().toISOString().slice(0, 13)}`;
    if (verdict !== "yes" && said !== this.lastSaid) {
      this.lastSaid = said;
      this.log(`AI limit reached (${{ address: "one visitor's daily share", hour: "this hour's share", day: `${this.config.limits.aiPerDay} calls today` }[verdict]}); quoting the site directly`);
    }
    return verdict === "yes";
  }

  async chat(input: any, address: string): Promise<{ status: number; data: unknown }> {
    const { config, store } = this;
    const message = typeof input?.message === "string" ? input.message.trim() : "";
    const visitor = typeof input?.visitor === "string" && /^[\w-]{8,64}$/.test(input.visitor) ? input.visitor : "none";
    if (!message) return { status: 400, data: { error: "Please type a question." } };
    if (message.length > config.limits.maxCharacters) return { status: 400, data: { error: `Please keep your question under ${config.limits.maxCharacters} characters.` } };

    const began = Date.now();
    const visit = store.visit(visitor === "none" ? `none ${address}` : visitor, address, config.limits);
    let reply: Reply;
    if (!visit.allowed) {
      reply = { kind: "limit", text: `You've reached the message limit for now. You can ask again in about ${visit.minutes} ${visit.minutes === 1 ? "minute" : "minutes"}, or contact us directly:`, sources: [], contact: true };
    } else {
      const { sessions } = this, key = `${visitor}|${address}`;
      const session = visitor === "none" ? undefined : sessions.get(key);
      reply = await answer(message, session && input.fresh !== true && session.at > Date.now() - SESSION_MS ? session.turns : [], this.knowledge, config, this.ai, this.log, { cache: this.cache, allowAi: () => this.allowAi(address) });
      if (visitor !== "none" && (reply.kind === "answer" || reply.kind === "unknown")) {
        if (sessions.size >= MAX_SESSIONS) sessions.delete(sessions.keys().next().value!);
        sessions.delete(key);
        sessions.set(key, { turns: [{ question: redact(message), topic: reply.sources.length === 1 ? reply.sources[0].title : "", from: reply.sources[0] }], at: Date.now() });
      }
      try { store.record({ kind: reply.busy ? "busy" : reply.kind, how: reply.how, model: reply.model, prompt: PROMPT_VERSION, ms: Date.now() - began, question: redact(message) }); }
      catch (e) { this.log(`could not write the log: ${(e as Error).message}`); } // never lose a good answer over the log
    }
    return { status: reply.kind === "limit" ? 429 : 200, data: {
      kind: reply.kind, text: reply.text, sources: reply.sources, how: reply.how, suggestions: reply.suggestions, remaining: visit.remaining,
      contact: reply.contact ? config.contact : undefined,
    } };
  }

  cleanUp() {
    this.store.cleanUp(); this.cache.cleanUp();
    for (const [id, s] of this.sessions) if (s.at < Date.now() - SESSION_MS) this.sessions.delete(id);
  }
  close() { this.closed = true; this.knowledge.stop(); this.store.close(); }
}
