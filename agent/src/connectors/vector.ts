// Vector databases. Each record holds the original text next to its vector, and only that text is read: a stored vector can
// be searched only with the exact model that made it, so the agent builds its own small index from the text instead.
// pgvector and Supabase are read by the postgres connector, MongoDB Atlas by the mongodb one.
import type { Source } from "../config.ts";
import { getPath, type Row } from "../documents.ts";
import { getJson } from "./http.ts";
import { add, MAX_ROWS, mapRows, type Loaded } from "./index.ts";

type VectorSource = Extract<Source, { type: "vector" }>;
const PAGE = 100;

export async function loadVector(source: VectorSource, siteUrl: string): Promise<Loaded> {
  const out: Loaded = { docs: [], notes: [] };
  for (const c of source.collections) {
    const rows: Row[] = [];
    for await (const page of READ[source.engine](source, source.url.replace(/\/$/, ""), encodeURIComponent(c.collection))) {
      rows.push(...page);
      if (rows.length > MAX_ROWS) break;
    }
    const where = Object.entries(c.where ?? {});
    const kept = rows.filter((r) => where.every(([k, v]) => (getPath(r, k) ?? null) === v));
    const part = mapRows(kept, c, siteUrl, `${source.engine} ${c.collection}`);
    if (rows.length > MAX_ROWS) part.incomplete = true;
    add(out, part);
  }
  return out;
}

const READ: Record<VectorSource["engine"], (s: VectorSource, url: string, name: string) => AsyncGenerator<Row[]>> = {
  async *qdrant(s, url, name) {
    for (let offset: unknown = null; ;) {
      const { result } = (await getJson(`${url}/collections/${name}/points/scroll`, key(s, "api-key"), { limit: PAGE, with_payload: true, with_vector: false, ...(offset !== null && { offset }) })).data;
      yield result.points.map((p: any) => ({ id: p.id, ...p.payload }));
      offset = result.next_page_offset ?? null;
      if (offset === null) return;
    }
  },
  async *chroma(s, url, name) {
    const base = `${url}/api/v2/tenants/${encodeURIComponent(s.tenant ?? "default_tenant")}/databases/${encodeURIComponent(s.database ?? "default_database")}/collections`, headers = key(s, "x-chroma-token");
    const { id } = (await getJson(`${base}/${name}`, headers)).data;
    for (let offset = 0; ; offset += PAGE) {
      const { data } = await getJson(`${base}/${id}/get`, headers, { limit: PAGE, offset, include: ["documents", "metadatas"] });
      yield data.ids.map((row: string, i: number) => ({ id: row, document: data.documents?.[i], ...data.metadatas?.[i] }));
      if (data.ids.length < PAGE) return;
    }
  },
  async *weaviate(s, url, name) {
    const headers = s.apiKey ? { authorization: `Bearer ${s.apiKey}` } : undefined;
    for (let after = ""; ;) {
      const { objects = [] } = (await getJson(`${url}/v1/objects?class=${name}&limit=${PAGE}${after && `&after=${after}`}`, headers)).data;
      yield objects.map((o: any) => ({ id: o.id, ...o.properties }));
      if (objects.length < PAGE) return;
      after = objects.at(-1).id;
    }
  },
  /** `collection` is the namespace, and `url` the address of the index. */
  async *pinecone(s, url, name) {
    const headers = { ...key(s, "api-key"), "x-pinecone-api-version": "2025-10" };
    for (let token = ""; ;) {
      const { data } = await getJson(`${url}/vectors/list?namespace=${name}&limit=${PAGE}${token && `&paginationToken=${encodeURIComponent(token)}`}`, headers);
      const ids = (data.vectors ?? []).map((v: any) => `ids=${encodeURIComponent(v.id)}`);
      if (ids.length) yield Object.values((await getJson(`${url}/vectors/fetch?namespace=${name}&${ids.join("&")}`, headers)).data.vectors as Record<string, any>).map((v) => ({ id: v.id, ...v.metadata }));
      token = data.pagination?.next ?? "";
      if (!token) return;
    }
  },
};
const key = (s: VectorSource, header: string) => (s.apiKey ? { [header]: s.apiKey } : undefined);
