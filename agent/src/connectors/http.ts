const MAX_BYTES = 5_000_000;
export const USER_AGENT = "site-support-agent/0.1";

export interface Fetched { status: number; url: string; type: string; headers: Headers; body: string }

/** One place for time and size limits on everything downloaded. */
export async function get(url: string, headers: Record<string, string> = {}, maxBytes = MAX_BYTES, body?: unknown): Promise<Fetched> {
  const res = await fetch(url, { ...(body !== undefined && { method: "POST", body: JSON.stringify(body) }), headers: { "user-agent": USER_AGENT, ...(body !== undefined && { "content-type": "application/json" }), ...headers }, signal: AbortSignal.timeout(20_000) });
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of res.body ?? []) {
    size += part.length;
    if (size > maxBytes) throw new Error(`${url} is larger than ${maxBytes / 1e6} MB.`);
    parts.push(part);
  }
  const type = res.headers.get("content-type") ?? "";
  const bytes = Buffer.concat(parts);
  const charset = type.match(/charset=["']?([\w-]+)/i)?.[1] ?? bytes.subarray(0, 2048).toString("latin1").match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] ?? "utf-8";
  let text: string;
  try { text = new TextDecoder(charset).decode(bytes); } catch { text = bytes.toString("utf8"); }
  return { status: res.status, url: res.url, type, headers: res.headers, body: text };
}

export async function getJson(url: string, headers?: Record<string, string>, body?: unknown): Promise<{ data: any; headers: Headers }> {
  const res = await get(url, headers, 20_000_000, body);
  if (res.status !== 200) throw new Error(`${new URL(url).origin}${new URL(url).pathname} answered with status ${res.status}.`);
  try { return { data: JSON.parse(res.body), headers: res.headers }; }
  catch { throw new Error(`${new URL(url).pathname} did not return JSON.`); }
}
