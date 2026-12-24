import type { Source } from "../config.ts";
import type { Doc, Mapping, Row } from "../documents.ts";
import { rowToDoc, unreadableFlags } from "../documents.ts";

export interface Loaded {
  docs: Doc[];
  notes: string[];
  /** Something was cut short or could not be read, so nothing may be counted or compared over this content. */
  incomplete?: boolean;
  /** Rows found per table or list, to notice when one that had content suddenly has none. */
  parts?: Record<string, number>;
  /** Pages that could not be opened this time; the previous copy is kept. */
  failedUrls?: string[];
}
export function add(to: Loaded, part: Loaded) {
  to.docs.push(...part.docs);
  to.notes.push(...part.notes);
  to.incomplete ||= part.incomplete;
  to.parts = { ...to.parts, ...part.parts };
}

export const MAX_ROWS = 20_000;

/** Turns rows into documents and counts what could not be used, so that nothing is dropped silently. */
export function mapRows(rows: Row[], mapping: Mapping, siteUrl: string, name: string): Loaded {
  const notes: string[] = [];
  if (rows.length > MAX_ROWS) notes.push(`${name}: only the first ${MAX_ROWS} rows were read.`);
  const docs = rows.slice(0, MAX_ROWS).map((r) => rowToDoc(r, mapping, siteUrl)).filter((d): d is Doc => d !== null);
  const skipped = Math.min(rows.length, MAX_ROWS) - docs.length;
  if (skipped) notes.push(`${name}: ${skipped} of ${rows.length} rows skipped because the title, link or text was empty.`);
  if (!rows.length) notes.push(`${name}: no rows found. Check the name and the "where" filter.`);
  const flags = rows.slice(0, MAX_ROWS).flatMap((r) => unreadableFlags(r, mapping));
  if (flags.length) notes.push(`${name}: ${flags.length} yes/no values in ${[...new Set(flags)].join(", ")} were not understood, so those lines were left out.`);
  if (mapping.price) {
    const without = docs.filter((d) => d.price === null).length;
    if (without) notes.push(`${name}: ${without} rows have no single readable price and are left out of price comparisons.`);
  }
  return { docs, notes, incomplete: rows.length > MAX_ROWS, parts: { [name]: rows.length } };
}

// Loaded on demand: a site that uses one database never needs the drivers for the others.
export async function loadSource(source: Source, siteUrl: string): Promise<Loaded> {
  switch (source.type) {
    case "postgres": case "mysql": case "sqlite": return (await import("./sql.ts")).loadSql(source, siteUrl);
    case "mongodb": return (await import("./mongodb.ts")).loadMongo(source, siteUrl);
    case "vector": return (await import("./vector.ts")).loadVector(source, siteUrl);
    case "json": return (await import("./json.ts")).loadJson(source, siteUrl);
    case "wordpress": return (await import("./wordpress.ts")).loadWordPress(source);
    case "website": return (await import("./website.ts")).loadWebsite(source);
  }
}
