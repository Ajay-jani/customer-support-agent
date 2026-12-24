// Message limits and a small log, in one SQLite file, so that a restart does not hand everyone a fresh allowance.
import { createHmac, randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const HOUR = 3_600_000;
const KEEP_LOG_DAYS = 30;

/** One home gets a whole block of IPv6 addresses (a /64), so the block is what counts as one address. */
export function network(address: string): string {
  // Some proxies add the port, which is new for every connection: 1.2.3.4:5678 or [2001:db8::1]:443
  address = address.replace(/^(\d+\.\d+\.\d+\.\d+):\d+$/, "$1").replace(/^\[([^\]]+)\](:\d+)?$/, "$1");
  const v4 = address.match(/^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)$/i);
  if (v4) return v4[1];
  if (!address.includes(":")) return address;
  const [head, tail] = address.split("%")[0].toLowerCase().split("::");
  const a = head ? head.split(":") : [], b = tail ? tail.split(":") : [];
  const full = tail === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b];
  return full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

export class Store {
  readonly db: DatabaseSync;
  private salt: string;

  constructor(dir: string) {
    if (dir !== ":memory:") mkdirSync(dir, { recursive: true });
    this.db = new DatabaseSync(dir === ":memory:" ? dir : join(dir, "agent.db"));
    this.db.exec(`PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 2000;
      CREATE TABLE IF NOT EXISTS counts (key TEXT, period INTEGER, n INTEGER, PRIMARY KEY (key, period));
      CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE IF NOT EXISTS log (at INTEGER, kind TEXT, how TEXT, model TEXT, prompt TEXT, ms INTEGER, question TEXT);`);
    this.db.prepare("INSERT OR IGNORE INTO settings VALUES ('salt', ?)").run(randomBytes(32).toString("hex"));
    this.salt = this.db.prepare("SELECT value FROM settings WHERE name = 'salt'").get()!.value as string;
  }

  /** Visitors and addresses are stored only as keyed hashes that cannot be turned back into an IP address. */
  private hash(value: string) { return createHmac("sha256", this.salt).update(value).digest("base64url").slice(0, 22); }

  private bump(key: string, length: number, now: number): number {
    return this.db.prepare("INSERT INTO counts VALUES (?, ?, 1) ON CONFLICT DO UPDATE SET n = n + 1 RETURNING n").get(key, Math.floor(now / length))!.n as number;
  }

  /** Counts one message. The address limit exists because a visitor can clear their browser to get a new visitor id. */
  visit(visitor: string, address: string, limits: { perVisitorPerHour: number; perAddressPerHour: number }, now = Date.now()) {
    const byVisitor = this.bump(`v:${this.hash(visitor)}`, HOUR, now);
    // A visitor who is already stopped must not use up the allowance of others behind the same address.
    const over = byVisitor > limits.perVisitorPerHour;
    const byAddress = over ? 0 : this.bump(`a:${this.hash(network(address))}`, HOUR, now);
    const left = over ? -1 : Math.min(limits.perVisitorPerHour - byVisitor, limits.perAddressPerHour - byAddress);
    return { allowed: left >= 0, remaining: Math.max(0, left), minutes: Math.ceil((HOUR - (now % HOUR)) / 60_000) };
  }

  /** One AI call, counted for the visitor's address, the hour and the day. The hourly share means a sudden rush or an
   *  abuser in the morning cannot leave everybody else without AI for the rest of the day. */
  aiAllowed(address: string, limits: { aiPerDay: number; aiPerAddressPerDay: number }, now = Date.now()): "yes" | "address" | "hour" | "day" {
    const used = (key: string, length: number) => (this.db.prepare("SELECT n FROM counts WHERE key = ? AND period = ?").get(key, Math.floor(now / length))?.n as number) ?? 0;
    const own = `ai-address:${this.hash(network(address))}`;
    if (used("ai-day", 24 * HOUR) >= limits.aiPerDay) return "day";
    if (used("ai-hour", HOUR) >= Math.ceil(limits.aiPerDay / 5)) return "hour";
    if (used(own, 24 * HOUR) >= limits.aiPerAddressPerDay) return "address";
    this.bump("ai-day", 24 * HOUR, now); this.bump("ai-hour", HOUR, now); this.bump(own, 24 * HOUR, now);
    return "yes";
  }

  record(e: { kind: string; how?: string; model?: string; prompt: string; ms: number; question: string }) {
    this.db.prepare("INSERT INTO log VALUES (?, ?, ?, ?, ?, ?, ?)").run(Date.now(), e.kind, e.how ?? null, e.model ?? null, e.prompt, e.ms, e.question.slice(0, 500));
  }

  /** What visitors asked and the website could not answer, most asked first. */
  unanswered(limit = 10): string[] {
    return this.db.prepare("SELECT question FROM log WHERE kind = 'unknown' GROUP BY LOWER(question) ORDER BY COUNT(*) DESC, MAX(at) DESC LIMIT ?").all(limit).map((r) => r.question as string);
  }

  cleanUp(now = Date.now()) {
    this.db.prepare("DELETE FROM counts WHERE (key NOT IN ('ai-day') AND key NOT LIKE 'ai-address:%' AND period < ?) OR ((key = 'ai-day' OR key LIKE 'ai-address:%') AND period < ?)").run(Math.floor(now / HOUR) - 1, Math.floor(now / (24 * HOUR)) - 1);
    this.db.prepare("DELETE FROM log WHERE at < ?").run(now - KEEP_LOG_DAYS * 24 * HOUR);
  }
  close() { this.db.close(); }
}
