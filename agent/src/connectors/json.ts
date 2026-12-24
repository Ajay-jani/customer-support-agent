// A JSON file, or any REST API: Directus, Supabase, Strapi, Airtable-style exports, or your own endpoint.
// This is also the route for databases without a connector of their own.
import { readFile } from "node:fs/promises";
import type { Source } from "../config.ts";
import { getPath, type Row } from "../documents.ts";
import { getJson } from "./http.ts";
import { MAX_ROWS, mapRows, type Loaded } from "./index.ts";

export async function loadJson(source: Extract<Source, { type: "json" }>, siteUrl: string): Promise<Loaded> {
  const pick = (data: any): Row[] => {
    const list = source.list ? getPath(data, source.list) : data;
    if (!Array.isArray(list)) throw new Error(`json ${source.from}: expected a list${source.list ? ` at "${source.list}"` : ""}. Set "list" to where the items are, such as "data".`);
    return list;
  };
  let rows: Row[] = [];
  if (!/^https?:/.test(source.from)) rows = pick(JSON.parse(await readFile(source.from, "utf8")));
  else if (!source.paging) rows = pick((await getJson(source.from, source.headers)).data);
  else {
    const { offset, limit, size } = source.paging;
    while (rows.length <= MAX_ROWS) {
      const url = new URL(source.from);
      url.searchParams.set(offset, String(rows.length));
      url.searchParams.set(limit, String(size));
      const page = pick((await getJson(url.href, source.headers)).data);
      rows.push(...page);
      if (page.length < size) break;
    }
  }
  const where = Object.entries(source.where ?? {});
  if (where.length) rows = rows.filter((r) => where.every(([k, v]) => (getPath(r, k) ?? null) === v));
  const out = mapRows(rows, source, siteUrl, `json ${source.kind ?? source.from}`);
  // Many APIs stop at a round number without saying so.
  if (!source.paging && /^https?:/.test(source.from) && rows.length && rows.length % 100 === 0) out.notes.push(`json ${source.kind ?? source.from}: exactly ${rows.length} items came back. If the API limits its page size, set "paging" so none are missed.`);
  return out;
}
