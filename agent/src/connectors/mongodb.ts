import type { Source } from "../config.ts";
import { columnsOf, type Row } from "../documents.ts";
import { add, MAX_ROWS, mapRows, type Loaded } from "./index.ts";

export async function loadMongo(source: Extract<Source, { type: "mongodb" }>, siteUrl: string): Promise<Loaded> {
  const { MongoClient } = await import("mongodb");
  const client = new MongoClient(source.connection, { serverSelectionTimeoutMS: 10_000 });
  const out: Loaded = { docs: [], notes: [] };
  try {
    await client.connect();
    for (const c of source.collections) {
      // Only find() is used. "where" was already checked to hold plain values, so it cannot carry $where code.
      const rows = await client.db(source.database).collection(c.collection)
        .find(c.where ?? {}, { projection: Object.fromEntries(columnsOf(c).map((k) => [k, 1])), maxTimeMS: 30_000 })
        .limit(MAX_ROWS + 1).toArray();
      add(out, mapRows(rows as Row[], c, siteUrl, `mongodb ${c.collection}`));
    }
  } finally { await client.close(); }
  return out;
}
