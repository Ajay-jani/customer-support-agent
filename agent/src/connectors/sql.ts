// PostgreSQL, MySQL / MariaDB and SQLite.
// The queries are built only from the configuration. Nothing a visitor or an AI writes ever reaches a database.
import type { Source } from "../config.ts";
import { columnsOf, type Row } from "../documents.ts";
import { draftNote, unusedStatus } from "../public.ts";
import { add, MAX_ROWS, mapRows, type Loaded } from "./index.ts";

type SqlSource = Extract<Source, { type: "postgres" | "mysql" | "sqlite" }>;
type Run = (sql: string, params: unknown[]) => Promise<Row[]>;

export async function loadSql(source: SqlSource, siteUrl: string): Promise<Loaded> {
  const out: Loaded = { docs: [], notes: [] };
  await connect(source, async (run) => {
    for (const c of source.collections) {
      const quote = (name: string) => quoteName(name, source.type === "mysql" ? "`" : '"');
      const params: unknown[] = [];
      const conditions = Object.entries(c.where ?? {}).map(([column, value]) => {
        if (value === null) return `${quote(column)} IS NULL`;
        // SQLite stores yes/no as 1/0 and its driver refuses booleans.
        params.push(source.type === "sqlite" && typeof value === "boolean" ? Number(value) : value);
        return `${quote(column)} = ${source.type === "postgres" ? `$${params.length}` : "?"}`;
      });
      // "info.about" is a value inside the JSON column "info": read the column, pick the value out afterwards.
      const columns = [...new Set(columnsOf(c).map((name) => name.split(".")[0]))];
      const sql = `SELECT ${columns.map(quote).join(", ")} FROM ${quote(c.table)}${conditions.length ? ` WHERE ${conditions.join(" AND ")}` : ""} LIMIT ${MAX_ROWS + 1}`;
      add(out, mapRows(await run(sql, params), c, siteUrl, `${source.type} ${c.table}`));
    }
    // Last, and only advice: a login that may not look at the catalogue must not lose its content over it.
    try {
      for (const c of source.collections) {
        const status = unusedStatus(await columnNames(source.type, c.table, run), c.where);
        if (status) out.notes.push(draftNote(`${source.type} ${c.table}`, status));
      }
    } catch { /* no advice */ }
  });
  return out;
}

/** Names only, from the database's own catalogue, to warn about drafts. */
async function columnNames(type: SqlSource["type"], table: string, run: Run): Promise<string[]> {
  const [name, schema] = table.split(".").reverse();
  if (type === "sqlite") return (await run("SELECT name AS col FROM pragma_table_info(?)", [name])).map((r) => String(r.col));
  const mark = (n: number) => (type === "postgres" ? `$${n}` : "?");
  const here = schema ? `table_schema = ${mark(2)}` : type === "postgres" ? "table_schema = ANY (current_schemas(false))" : "table_schema = DATABASE()";
  return (await run(`SELECT column_name AS col FROM information_schema.columns WHERE table_name = ${mark(1)} AND ${here}`, schema ? [name, schema] : [name])).map((r) => String(r.col));
}

export function quoteName(name: string, q: string): string {
  if (!/^[\p{L}\p{N}_$ -]+(\.[\p{L}\p{N}_$ -]+)?$/u.test(name)) throw new Error(`"${name}" is not a usable table or column name.`);
  return name.split(".").map((p) => q + p + q).join(".");
}

/** Every connection is opened read-only, as a second safeguard on top of a read-only database user. */
export async function connect(source: SqlSource, use: (run: Run) => Promise<void>): Promise<void> {
  if (source.type === "sqlite") {
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(source.file, { readOnly: true });
    try { await use(async (sql, params) => db.prepare(sql).all(...(params as any[])) as Row[]); }
    finally { db.close(); }
  } else if (source.type === "postgres") {
    const { default: pg } = await import("pg");
    const client = new pg.Client({ connectionString: source.connection, connectionTimeoutMillis: 10_000, statement_timeout: 30_000 });
    client.on("error", () => {}); // a dropped connection also rejects the query; without this it would stop the whole service
    await client.connect();
    try {
      await client.query("BEGIN READ ONLY");
      await use(async (sql, params) => (await client.query(sql, params)).rows);
    } finally { await client.end().catch(() => {}); }
  } else {
    const { createConnection } = await import("mysql2/promise");
    const db = await createConnection({ uri: source.connection, connectTimeout: 10_000, charset: "utf8mb4" });
    db.on("error", () => {});
    try {
      await db.query("START TRANSACTION READ ONLY");
      await use(async (sql, params) => (await db.query({ sql, values: params as any[], timeout: 30_000 }))[0] as Row[]);
    } finally { await db.end().catch(() => {}); }
  }
}
