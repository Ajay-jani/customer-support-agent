// A bare file server for the plain-HTML test site. Usage: node tests/static-server.ts [port]
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
const root = new URL("./sites/hotel/", import.meta.url);
export const serveHotel = (port: number): Promise<Server> => new Promise((resolve) => {
  const s = createServer(async (req, res) => {
    const name = (req.url ?? "/").split("?")[0].slice(1) || "index.html";
    if (!/^[\w-]+\.html$/.test(name)) return void res.writeHead(404).end();
    try { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(await readFile(new URL(name, root))); } catch { res.writeHead(404).end(); }
  }).listen(port, () => resolve(s));
});
if (import.meta.main) { const port = Number(process.argv[2] ?? 5100); await serveHotel(port); console.log(`Hotel test site on http://localhost:${port}`); }
