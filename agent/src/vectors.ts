// Search by meaning: "cracked shade" finds "my lamp arrived damaged". A small multilingual model runs inside this service,
// so it needs no key, has no daily limit and sends nothing anywhere. It is an optional extra: without it, word search works alone.
//
// The vectors are stored in the agent's own SQLite file and compared in memory. Even 20,000 passages take a few
// milliseconds, so a separate vector database would only add a server to look after.
import { createHash } from "node:crypto";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { Chunk } from "./documents.ts";
import type { Hit } from "./search.ts";

const MODEL = "Xenova/multilingual-e5-small";
const SIZE = 384;
const BATCH = 16;
type Embed = (texts: string[]) => Promise<Float32Array>;

export class Vectors {
  private db: DatabaseSync;
  private embed: Embed;
  private matrix = new Float32Array(0);
  private chunks: Chunk[] = [];
  private wanted: Chunk[] = [];

  constructor(db: DatabaseSync, embed: Embed) {
    this.db = db;
    this.embed = embed;
    db.exec("CREATE TABLE IF NOT EXISTS vectors (hash TEXT PRIMARY KEY, vector BLOB)");
  }

  /** Loads the model, downloading it once (about 140 MB). Returns null when the optional package is not installed. */
  static async load(db: DatabaseSync, dir: string, log: (l: string) => void): Promise<Vectors | null> {
    const embed = await (Vectors.shared ??= Vectors.loadModel(dir, log));
    return embed && new Vectors(db, embed);
  }
  /** One copy of the model in memory, however many websites this agent serves. */
  private static shared?: Promise<Embed | null>;
  private static async loadModel(dir: string, log: (l: string) => void): Promise<Embed | null> {
    try {
      const { pipeline, env } = await import("@huggingface/transformers");
      env.cacheDir = join(dir, "models");
      const run = await pipeline("feature-extraction", MODEL, { dtype: "q8" });
      return async (texts) => (await run(texts, { pooling: "mean", normalize: true })).data as Float32Array;
    } catch (e) {
      log(`search by meaning is off, using word search: ${(e as Error).message.split("\n")[0]}`);
      return null;
    }
  }

  get ready() { return this.chunks.length > 0; }

  /** Works through new or changed passages in small steps, so visitors are served meanwhile. */
  async index(chunks: Chunk[]): Promise<void> {
    this.wanted = chunks;
    const matrix = new Float32Array(chunks.length * SIZE);
    const text = (c: Chunk) => [c.title, c.heading, c.text].filter(Boolean).join(". ");
    const hashes = chunks.map((c) => createHash("sha256").update(`${MODEL}\n${text(c)}`).digest("base64url"));
    const find = this.db.prepare("SELECT vector FROM vectors WHERE hash = ?"), save = this.db.prepare("INSERT OR REPLACE INTO vectors VALUES (?, ?)");
    const missing: number[] = [];
    hashes.forEach((h, i) => {
      const row = find.get(h);
      const bytes = row && Uint8Array.from(row.vector as Uint8Array);
      if (bytes?.length === SIZE * 4) matrix.set(new Float32Array(bytes.buffer), i * SIZE);
      else missing.push(i);
    });
    for (let n = 0; n < missing.length; n += BATCH) {
      if (this.wanted !== chunks) return; // the site changed again meanwhile
      const part = missing.slice(n, n + BATCH);
      const out = await this.embed(part.map((i) => `passage: ${text(chunks[i])}`));
      part.forEach((i, j) => {
        const v = out.slice(j * SIZE, (j + 1) * SIZE);
        matrix.set(v, i * SIZE);
        save.run(hashes[i], new Uint8Array(v.buffer));
      });
      await new Promise((r) => setImmediate(r));
    }
    if (this.wanted !== chunks) return;
    this.matrix = matrix;
    this.chunks = chunks;
    if (chunks.length) this.db.prepare("DELETE FROM vectors WHERE hash NOT IN (SELECT value FROM json_each(?))").run(JSON.stringify(hashes));
  }

  /** The closest passages. The score only ranks: it cannot tell "answers this" from "is about the same thing". */
  async search(question: string, limit = 12): Promise<{ chunk: Chunk; score: number }[]> {
    const v = await this.embed([`query: ${question}`]);
    const { matrix, chunks } = this;
    const scores = new Float32Array(chunks.length);
    for (let i = 0; i < chunks.length; i++) { let s = 0; for (let j = 0, k = i * SIZE; j < SIZE; j++) s += matrix[k + j] * v[j]; scores[i] = s; }
    return Array.from(scores, (score, i) => ({ chunk: chunks[i], score })).sort((a, b) => b.score - a.score).slice(0, limit);
  }
}

/** Joins both rankings by position, so that neither kind of score has to be compared with the other. */
export function combine(words: Hit[], meaning: { chunk: Chunk }[], limit = 8): Hit[] {
  const all = new Map<number, Hit & { rank: number }>();
  const add = (list: { chunk: Chunk }[]) => list.forEach(({ chunk }, i) => {
    const hit = all.get(chunk.id) ?? { chunk, score: 0, coverage: words.find((h) => h.chunk.id === chunk.id)?.coverage ?? 0, rank: 0 };
    hit.rank += 1 / (10 + i);
    all.set(chunk.id, hit);
  });
  add(words); add(meaning);
  return [...all.values()].sort((a, b) => b.rank - a.rank).slice(0, limit);
}
