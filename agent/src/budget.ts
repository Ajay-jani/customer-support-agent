// Keeps the free AI allowances from running out, and keeps a troubled provider out of the way until it recovers.
// Everything is stored on disk: a restart must not forget that a daily limit is already used up.
import { DatabaseSync } from "node:sqlite";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;

export class ProviderError extends Error {
  readonly status: number;
  /** How long the provider asked us to wait, when it says so. */
  readonly retryAfterMs: number | null;
  /** A daily allowance is used up, not just a busy minute. */
  readonly daily: boolean;
  constructor(status: number, detail: string, retryAfter: string | null = null) {
    super(`status ${status}: ${detail.replace(/\s+/g, " ").slice(0, 300)}`);
    this.status = status;
    this.daily = status === 429 && /per[ -]?day|daily/i.test(detail);
    const said = retryAfter && /^[\d.]+$/.test(retryAfter) ? retryAfter : detail.match(/"retryDelay":\s*"([\d.]+)s"/)?.[1];
    this.retryAfterMs = said ? Number(said) * 1000 : null;
  }
}

/** Our own ceilings, set a little below what the free plans allowed in December 2026. The provider's own refusals
 *  always count for more: plans change without notice. */
export function ceiling(model: string): { minute: number; day: number } {
  if (/^gemini:.*lite/.test(model)) return { minute: 12, day: 500 };
  if (model.startsWith("gemini:")) return { minute: 5, day: 100 };
  if (model.startsWith("groq:")) return { minute: 3, day: 90 };
  if (model.startsWith("openrouter:")) return { minute: 10, day: 45 };
  // One allowance for the whole account. Cloudflare: 10,000 units, shared by two
  // models: 110 Gemma answers use about 4,750 of them and 150 GLM answers about 4,650. Requesty: 200. Z.ai publishes none.
  if (model.startsWith("cloudflare:")) return { minute: 30, day: /gemma/.test(model) ? 110 : /glm/.test(model) ? 150 : 60 };
  if (model.startsWith("requesty:")) return { minute: 18, day: 190 };
  if (model.startsWith("zai:")) return { minute: 10, day: 300 };
  if (model.startsWith("claude:")) return { minute: 30, day: Number(process.env.CLAUDE_PER_DAY) || 200 };
  // A paid model has a hard daily ceiling too, so a rush can never turn into a bill.
  if (model.startsWith("paid:")) return { minute: 30, day: Number(process.env.PAID_AI_PER_DAY) || 200 };
  return { minute: Infinity, day: Infinity };
}

/** From when calls count towards today. Google starts a new day at midnight in California and Cloudflare at midnight UTC.
 *  For the others the last 24 hours count, which is never too many. */
export function dayStart(model: string, now: number): number {
  if (model.startsWith("gemini:")) return now + untilPacificMidnight(now) - DAY;
  if (model.startsWith("cloudflare:")) return now - (now % DAY);
  return now - DAY;
}

export class Budget {
  private db: DatabaseSync;
  private limits: (model: string) => { minute: number; day: number };

  constructor(db: DatabaseSync = new DatabaseSync(":memory:"), limits = ceiling) {
    this.db = db;
    this.limits = limits;
    db.exec(`CREATE TABLE IF NOT EXISTS ai_calls (model TEXT, at INTEGER, result TEXT);
      CREATE INDEX IF NOT EXISTS ai_calls_at ON ai_calls (model, at);
      CREATE TABLE IF NOT EXISTS ai_rest (model TEXT PRIMARY KEY, until INTEGER, failures INTEGER, reason TEXT);`);
    // A key may have been corrected since the last start, so refused ones get a new chance.
    db.exec("DELETE FROM ai_rest WHERE reason LIKE 'status 40_:%'");
  }

  private since(model: string, from: number) { return this.db.prepare("SELECT COUNT(*) AS n FROM ai_calls WHERE model = ? AND at > ?").get(model, from)!.n as number; }

  available(model: string, now = Date.now()): boolean {
    const rest = this.db.prepare("SELECT until FROM ai_rest WHERE model = ?").get(model);
    if (rest && (rest.until as number) > now) return false;
    const { minute, day } = this.limits(model);
    return (minute === Infinity || this.since(model, now - MINUTE) < minute) && (day === Infinity || this.since(model, dayStart(model, now)) < day);
  }

  /** Calls that count towards today, and how many are allowed. */
  today(model: string, now = Date.now()) { return { used: this.since(model, dayStart(model, now)), limit: this.limits(model).day }; }

  /** Milliseconds until this model may be called again. */
  readyIn(model: string, now = Date.now()): number {
    const rest = (this.db.prepare("SELECT until FROM ai_rest WHERE model = ?").get(model)?.until as number) ?? 0;
    const { minute, day } = this.limits(model);
    if (day !== Infinity && this.since(model, dayStart(model, now)) >= day) return DAY;
    // The call that has to grow older than a minute before there is room for another.
    const oldest = minute === Infinity ? undefined : (this.db.prepare("SELECT at FROM ai_calls WHERE model = ? AND at > ? ORDER BY at DESC LIMIT 1 OFFSET ?").get(model, now - MINUTE, minute - 1)?.at as number | undefined);
    return Math.max(0, rest - now, oldest === undefined ? 0 : oldest + MINUTE - now);
  }

  /** True when only the per-minute limit is in the way, so a short wait helps. */
  waitable(model: string, now = Date.now()): boolean {
    const rest = this.db.prepare("SELECT until FROM ai_rest WHERE model = ?").get(model);
    return !(rest && (rest.until as number) > now + MINUTE) && this.since(model, dayStart(model, now)) < this.limits(model).day;
  }

  /** Writes the call down before it is made, so that calls made at the same moment cannot all slip under the limit. */
  begin(model: string, now = Date.now()): number { return Number(this.db.prepare("INSERT INTO ai_calls VALUES (?, ?, 'started')").run(model, now).lastInsertRowid); }
  private finish(id: number, result: string) { this.db.prepare("UPDATE ai_calls SET result = ? WHERE rowid = ?").run(result, id); }

  replied(id: number, model: string, accepted: boolean) {
    this.finish(id, accepted ? "used" : "failed our checks");
    this.db.prepare("DELETE FROM ai_rest WHERE model = ?").run(model);
  }
  cancelled(id: number) { this.finish(id, "not needed"); }

  /** Returns how long the model is left alone. */
  failed(id: number, model: string, error: unknown, now = Date.now()): number {
    const status = error instanceof ProviderError ? error.status : 0;
    this.finish(id, status ? `status ${status}` : "no reply");
    const failures = ((this.db.prepare("SELECT failures FROM ai_rest WHERE model = ?").get(model)?.failures as number) ?? 0) + 1;
    let rest = Math.min(10 * MINUTE, 10_000 * 2 ** (failures - 1)); // 10 s, 20 s, 40 s ... for anything that may pass
    if ([401, 402, 403, 404].includes(status) || (status === 400 && model.startsWith("claude:"))) rest = HOUR; // a wrong key, model name or empty balance does not fix itself
    if (status === 429) {
      const asked = (error as ProviderError).retryAfterMs;
      rest = (error as ProviderError).daily ? Math.max(asked ?? 0, model.startsWith("gemini:") ? untilPacificMidnight(now) : HOUR) : Math.max(asked ?? MINUTE, rest);
    }
    rest = Math.min(rest, DAY);
    this.db.prepare("INSERT OR REPLACE INTO ai_rest VALUES (?, ?, ?, ?)").run(model, now + rest, failures, (error as Error).message);
    return rest;
  }

  rejectKey(model: string, now = Date.now()) { this.db.prepare("INSERT OR REPLACE INTO ai_rest VALUES (?, ?, 1, 'status 401: the key was refused')").run(model, now + HOUR); }

  cleanUp(now = Date.now()) { this.db.prepare("DELETE FROM ai_calls WHERE at < ?").run(now - 30 * DAY); }
}

/** Google's daily allowances start again at midnight in California. */
export function untilPacificMidnight(now: number): number {
  const [h, m, s] = new Date(now).toLocaleTimeString("en-GB", { timeZone: "America/Los_Angeles" }).split(":").map(Number);
  return DAY - ((h % 24) * HOUR + m * MINUTE + s * 1000);
}
