// Remembers checked AI replies. The same question about the same content does not need a second AI call.
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Reply } from "./answer.ts";

const HOUR = 3_600_000;
const MAX_ROWS = 5000;

export class ReplyCache {
  private db: DatabaseSync;
  private asking = new Map<string, Promise<Reply>>();
  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec("CREATE TABLE IF NOT EXISTS replies (key TEXT PRIMARY KEY, reply TEXT, at INTEGER)");
  }

  /** `version` changes with the site's content and with our instructions, so an old price can never come back from memory. */
  static key(question: string, version: string) {
    return createHash("sha256").update(`${version}\n${question.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").replace(/[\s?.!]+$/, "").trim()}`).digest("base64url");
  }

  /** The stored reply, or the one being made right now for somebody else, or a new one. */
  async get(key: string, make: () => Promise<Reply>, now = Date.now()): Promise<Reply> {
    const row = this.db.prepare("SELECT reply, at FROM replies WHERE key = ?").get(key);
    if (row) {
      const reply = JSON.parse(row.reply as string) as Reply;
      // "I don't know" is kept for less time: another model may do better tomorrow.
      if (now - (row.at as number) < (reply.kind === "answer" ? 7 * 24 : 6) * HOUR) return { ...reply, model: "memory" };
    }
    const busy = this.asking.get(key);
    if (busy) return { ...(await busy), model: "memory" };
    const work = make();
    this.asking.set(key, work);
    try {
      const reply = await work;
      // Only what an AI decided is worth keeping. Quotes cost nothing, and are often a stand-in while the AI is busy.
      if (reply.model) this.db.prepare("INSERT OR REPLACE INTO replies VALUES (?, ?, ?)").run(key, JSON.stringify(reply), now);
      return reply;
    } finally { this.asking.delete(key); }
  }

  cleanUp(now = Date.now()) {
    this.db.prepare("DELETE FROM replies WHERE at < ?").run(now - 7 * 24 * HOUR);
    this.db.prepare("DELETE FROM replies WHERE key NOT IN (SELECT key FROM replies ORDER BY at DESC LIMIT ?)").run(MAX_ROWS);
  }
}
