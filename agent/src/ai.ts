// Free AI providers, used as one team: if a model is slow the next one starts beside it, and the first answer that
// passes our checks wins. budget.ts decides which models may be called at all. A provider is used only when its key is set. With no keys the agent still works.

import { Budget, ProviderError } from "./budget.ts";

export interface Model {
  name: string;
  /** Its free plan counts every word sent, so it gets the best passages instead of the whole site. */
  short?: boolean;
  ask(system: string, user: string, signal: AbortSignal): Promise<unknown>;
}
/** The same question with everything, or with only the best passages. */
export type Prompt = string | { full: string; short: string };

export const ANSWER_SCHEMA = {
  type: "object",
  properties: {
    // First, so that the model works it out before it commits to an answer. Visitors never see it.
    check: { type: "string" },
    answerable: { type: "boolean" },
    answer: { type: "string" },
    quotes: { type: "array", items: { type: "object", properties: { id: { type: "string" }, quote: { type: "string" } }, required: ["id", "quote"] } },
  },
  required: ["check", "answerable", "answer", "quotes"],
};

async function post(url: string, headers: Record<string, string>, body: unknown, signal: AbortSignal): Promise<any> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal });
  const text = await res.text();
  if (!res.ok) throw new ProviderError(res.status, text, res.headers.get("retry-after"));
  return JSON.parse(text);
}

const readJson = (text: unknown): unknown => JSON.parse(String(text ?? "").replace(/^\s*```(?:json)?|```\s*$/g, ""));

function gemini(model: string, key: string, base: string): Model {
  return {
    name: `gemini:${model}`,
    async ask(system, user, signal) {
      const data = await post(`${base}/v1beta/models/${model}:generateContent`, { "x-goog-api-key": key }, {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: user }] }],
        generationConfig: { responseMimeType: "application/json", responseJsonSchema: ANSWER_SCHEMA, maxOutputTokens: 1500, thinkingConfig: { thinkingLevel: "low" } },
      }, signal);
      const parts = data.candidates?.[0]?.content?.parts ?? [];
      return readJson(parts.filter((p: any) => !p.thought).map((p: any) => p.text ?? "").join(""));
    },
  };
}

/** Groq, OpenRouter, and local servers such as Ollama all speak this format. */
function openAiStyle(name: string, model: string, key: string, url: string): Model {
  return {
    name: `${name}:${model}`,
    short: name === "groq",
    async ask(system, user, signal) {
      const data = await post(url, key ? { authorization: `Bearer ${key}` } : {}, {
        // The whole max_tokens counts against Groq's per-minute allowance, used or not.
        model, temperature: 0.1, max_tokens: 900, ...(/gpt-oss/.test(model) && name === "groq" && { reasoning_effort: "low" }), response_format: { type: "json_object" },
        messages: [{ role: "system", content: system }, { role: "user", content: user }],
      }, signal);
      return readJson(data.choices?.[0]?.message?.content);
    },
  };
}

export type Task = "answer" | "messy" | "words";

/** Which model does which job, best first, from our own test on 24 December 2026. Each has its own free allowance.
 *  Gemini Flash-Lite: accurate and by far the largest allowance, so it takes the everyday questions.
 *  Qwen on Groq: best with broken spelling and mixed languages, and replies in half a second.
 *  GPT-OSS 20B: only finds search words. It must not answer customers: it told a guest who cancelled 4 days ahead that
 *  they would lose nothing, while the page charges the first night.
 *  The bigger free Gemini models were overloaded on almost every try and are left out. */
const TASKS: Record<Task, string> = {
  answer: "gemini:gemini-3.5-flash-lite,groq:qwen/qwen3.8-27b,groq:openai/gpt-oss-120b,gemini:gemini-3.1-flash-lite,openrouter:nvidia/nemotron-3.5-super-vl:free",
  messy: "groq:qwen/qwen3.8-27b,gemini:gemini-3.5-flash-lite,groq:openai/gpt-oss-120b,gemini:gemini-3.1-flash-lite,openrouter:nvidia/nemotron-3.5-super-vl:free",
  words: "groq:openai/gpt-oss-20b,groq:qwen/qwen3.8-27b,gemini:gemini-3.5-flash-lite",
};

/** Refuses anything that could cost money. Paid use has its own, separate switch (PAID_AI_*). */
export function mustBeFree(provider: string, model: string): void {
  const free = provider === "local" || provider === "groq" || (provider === "openrouter" && (model.endsWith(":free") || model === "openrouter/free")) ||
    (provider === "gemini" && /^gemini-(\d+(\.\d+)?-flash(-lite)?(-preview)?|flash-lite-latest|flash-latest|helium|4-helium|4-hydrogen)$/.test(model));
  if (!free) throw new Error(`AI_MODELS: "${provider}:${model}" is not on a free plan, so it was refused. To use a paid model on purpose, set PAID_AI_URL, PAID_AI_KEY and PAID_AI_MODEL instead.`);
}

/** A paid model is used only when all three PAID_AI_ settings are filled in. It then goes first, with the free ones behind it. */
function paid(env: NodeJS.ProcessEnv): Model[] {
  const set = [env.PAID_AI_URL, env.PAID_AI_KEY, env.PAID_AI_MODEL].filter(Boolean).length;
  if (!set) return [];
  if (set < 3) throw new Error("To use a paid model, set all three: PAID_AI_URL, PAID_AI_KEY and PAID_AI_MODEL. To stay free, leave all three empty.");
  return [openAiStyle("paid", env.PAID_AI_MODEL!, env.PAID_AI_KEY!, env.PAID_AI_URL!)];
}

export function modelsFromEnv(env: NodeJS.ProcessEnv = process.env, task: Task = "answer"): Model[] {
  const free = (env.AI_MODELS || TASKS[task]).split(",").map((s) => s.trim()).filter(Boolean).flatMap((entry) => {
    const at = entry.indexOf(":");
    const provider = entry.slice(0, at), model = entry.slice(at + 1);
    if (!["gemini", "groq", "openrouter", "local"].includes(provider)) throw new Error(`AI_MODELS: "${entry}" is not understood. Use gemini:, groq:, openrouter: or local: followed by a model name.`);
    mustBeFree(provider, model);
    if (provider === "gemini") return env.GEMINI_API_KEY ? [gemini(model, env.GEMINI_API_KEY, env.GEMINI_BASE_URL ?? "https://generativelanguage.googleapis.com")] : [];
    if (provider === "groq") return env.GROQ_API_KEY ? [openAiStyle(provider, model, env.GROQ_API_KEY, "https://api.groq.com/openai/v1/chat/completions")] : [];
    if (provider === "openrouter") return env.OPENROUTER_API_KEY ? [openAiStyle(provider, model, env.OPENROUTER_API_KEY, "https://openrouter.ai/api/v1/chat/completions")] : [];
    return env.LOCAL_AI_URL ? [openAiStyle(provider, model, "", env.LOCAL_AI_URL)] : [];
  });
  return [...paid(env), ...free];
}
export const teamFromEnv = (env: NodeJS.ProcessEnv = process.env): Team => ({ answer: modelsFromEnv(env), messy: modelsFromEnv(env, "messy"), words: modelsFromEnv(env, "words") });
export type Team = Record<Task, Model[]>;

/** Two models of one maker tend to make the same mistake, so a second opinion should come from another maker. */
const maker = (name: string) => name.match(/gemini|gemma|qwen|gpt|nemotron|llama|glm/i)?.[0].toLowerCase() ?? name;

export interface ChainOptions {
  /** Start the next model beside a slow one after this long. */
  hedgeMs?: number;
  /** Give up on AI for this question after this long. */
  budgetMs?: number;
  /** When every model is busy, wait at most this long for one to come free. */
  waitMs?: number;
  /** Questions using AI at the same time. More would only hit the per-minute limits together. */
  parallel?: number;
  budget?: Budget;
  log?: (line: string) => void;
}
const REPLIES_PER_QUESTION = 3; // answers paid for from the allowance
const TRIES_PER_QUESTION = 6; // including models that refuse at once because they are full or down
const PER_CALL_MS = 9000; // a free model that has not answered by now is overloaded

export class AiChain {
  /** The everyday order; also the list of all models for reporting. */
  readonly models: Model[];
  private team: Team;
  readonly budget: Budget;
  private options: ChainOptions;
  private active = 0;
  constructor(models: Model[] | Team, options: ChainOptions = {}) {
    this.team = Array.isArray(models) ? { answer: models, messy: models, words: models } : models;
    this.models = this.team.answer;
    this.options = options; this.budget = options.budget ?? new Budget();
  }

  get enabled() { return this.models.length > 0; }
  get available() { return this.models.some((m) => this.budget.available(m.name)); }

  /** `accept` checks a raw reply and returns the usable result, or null to try the next model.
   *  `patient` waits for a busy model: worth it when there is nothing else to say to the visitor.
   *  `allow` is asked before every call, so that one visitor or one busy hour cannot use up everything. */
  async ask<T>(system: string, user: Prompt, accept: (raw: unknown) => T | null, allow: () => boolean = () => true, task: Task = "answer", patient = false): Promise<{ result: T; model: string } | null> {
    const { hedgeMs = 5000, budgetMs = 25_000, waitMs = 0, parallel = 4, log = () => {} } = this.options;
    const deadline = Date.now() + budgetMs;
    // In a rush, wait a moment for a place. If none comes free the visitor still gets the site's own words.
    for (const end = Date.now() + Math.min(4000, budgetMs); this.active >= parallel; ) {
      if (Date.now() > end) { log("AI is busy with other visitors; quoting the site"); return null; }
      await new Promise((r) => setTimeout(r, 50));
    }
    this.active++;
    const stop = new AbortController();
    try { return await this.race(this.team[task], system, user, accept, allow, stop, deadline, hedgeMs, log, patient ? waitMs : 0); }
    finally { this.active--; stop.abort(); }
  }

  private async race<T>(models: Model[], system: string, user: Prompt, accept: (raw: unknown) => T | null, allow: () => boolean, stop: AbortController, deadline: number, hedgeMs: number, log: (l: string) => void, waitMs: number) {
    const queue = [...models];
    const running = new Set<Promise<void>>();
    let winner: { result: T; model: string } | null = null;
    let started = 0, replies = 0;
    const patience = Date.now() + waitMs, retried = new Set<Model>();
    const room = () => started < TRIES_PER_QUESTION && replies + running.size < REPLIES_PER_QUESTION;

    const start = (model: Model) => {
      const began = Date.now(), call = this.budget.begin(model.name);
      started++;
      const run = (async () => {
        let raw: unknown;
        try { raw = await model.ask(system, typeof user === "string" ? user : model.short ? user.short : user.full, AbortSignal.any([stop.signal, AbortSignal.timeout(Math.max(1, Math.min(PER_CALL_MS, deadline - began)))])); }
        catch (e) {
          if (stop.signal.aborted) return this.budget.cancelled(call);
          const rest = this.budget.failed(call, model.name, e);
          // Overload often passes within seconds, so it may be asked once more.
          if (waitMs && !retried.has(model)) { retried.add(model); queue.push(model); }
          return log(`${model.name} failed, resting ${Math.round(rest / 1000)}s: ${(e as Error).message}`);
        }
        const result = accept(raw);
        replies++;
        this.budget.replied(call, model.name, result !== null);
        log(`${model.name} ${result === null ? "rejected by checks" : "accepted"} ${Date.now() - began}ms`);
        if (result !== null) winner ??= { result, model: model.name };
        else queue.sort((a, b) => Number(maker(a.name) === maker(model.name)) - Number(maker(b.name) === maker(model.name)));
      })();
      running.add(run);
      run.finally(() => running.delete(run));
    };

    while (!winner && Date.now() < deadline) {
      const free = room() ? queue.findIndex((m) => this.budget.available(m.name)) : -1;
      if (free >= 0) {
        if (allow()) start(queue.splice(free, 1)[0]);
        else queue.length = 0;
      }
      if (!running.size) {
        if (!room() || !queue.length) break;
        const wait = Math.min(...queue.map((m) => this.budget.readyIn(m.name)));
        if (Date.now() + wait > patience) break;
        log(`all models busy, waiting ${Math.ceil(wait / 1000)}s`);
        await new Promise((r) => setTimeout(r, wait + 20));
        continue;
      }
      const more = room() && queue.some((m) => this.budget.available(m.name));
      let timer: NodeJS.Timeout | undefined;
      const pause = new Promise<void>((r) => { timer = setTimeout(r, more ? hedgeMs : Math.max(1, deadline - Date.now())); });
      await Promise.race([pause, ...running]);
      clearTimeout(timer);
    }
    return winner as { result: T; model: string } | null;
  }
}
