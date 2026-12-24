// Claude, the paid first choice. Nothing here runs until a real ANTHROPIC_API_KEY is filled in: without one the free team does all the work.
import type Anthropic from "@anthropic-ai/sdk";
import { ANSWER_SCHEMA, type Model, type Task } from "./ai.ts";
import { ProviderError } from "./budget.ts";

type Effort = "low" | "medium";
/** The model that fits each job first, then a stronger or different one for a second opinion.
 *  Haiku finds search words, Sonnet takes everyday questions, Opus takes the ones with
 *  conditions and exceptions, and long or badly written ones. */
const HARD: [string, Effort][] = [["claude-opus-5-6", "medium"], ["claude-sonnet-5-6", "medium"]];
const TASKS: Record<Task, [string, Effort][]> = {
  words: [["claude-haiku-5-5", "low"]],
  answer: [["claude-sonnet-5-6", "low"], ["claude-opus-5-6", "low"]],
  messy: HARD,
  hard: HARD,
};

// Loaded on first use, so an agent without a key does not carry it in memory. Our own chain does the retrying.
const connect = async (key: string, url?: string) => new (await import("@anthropic-ai/sdk")).default({ apiKey: key, maxRetries: 0, ...(url && { baseURL: url }) });

export function claude(key: string, task: Task, url?: string): Model[] {
  let client: Promise<Anthropic> | undefined;
  const open = () => (client ??= connect(key, url));
  return TASKS[task].map(([model, effort]) => ({
    name: `claude:${model}`,
    timeoutMs: 20_000, // it thinks before it answers
    async ask(system, user, signal) {
      const [{ APIError }, { jsonSchemaOutputFormat }] = await Promise.all([import("@anthropic-ai/sdk"), import("@anthropic-ai/sdk/helpers/json-schema")]);
      try {
        // max_tokens includes the thinking, so it has to be far above the length of an answer.
        const reply = await (await open()).messages.parse({ model, max_tokens: 4000, system, messages: [{ role: "user", content: user }], output_config: { effort, format: jsonSchemaOutputFormat(ANSWER_SCHEMA) } }, { signal });
        // Cut off, or declined: the next model in the chain takes the question.
        if (reply.stop_reason !== "end_turn") throw new Error(`no usable reply: ${reply.stop_reason}`);
        return reply.parsed_output;
      } catch (e) {
        if (e instanceof APIError && e.status) throw new ProviderError(e.status, e.message, e.headers?.get("retry-after") ?? null);
        throw e;
      }
    },
    /** Listing the models is free. It proves the key, but not that there is credit: a first question shows that. */
    async checkKey() {
      const { APIError } = await import("@anthropic-ai/sdk");
      try { await (await open()).models.list({ limit: 1 }, { timeout: 8000 }); return "ok"; }
      catch (e) { return e instanceof APIError && (e.status === 401 || e.status === 403) ? "wrong" : "unknown"; }
    },
  }));
}
