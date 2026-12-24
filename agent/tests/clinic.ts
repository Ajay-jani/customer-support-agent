// A small business the agent has never seen. Its facts can be changed, as a client would do on the real site.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { parseConfig } from "../src/config.ts";

export const facts = { founder: "Meera Shah", people: "12", price: "₹900", weeks: "3 weeks" };
export const changed = { founder: "Kiran Patel", people: "20", price: "₹1,200", weeks: "5 weeks" };

export async function openClinic() {
  const now = { ...facts };
  const pages: Record<string, (() => string) | undefined> = {
    "/": () => `<title>Bright Smile Dental</title><main><h1>Bright Smile Dental</h1><p>A family dental clinic in Surat. We offer cleaning, braces, implants and whitening for adults and children.</p><a href="/about">About</a> <a href="/care">Treatments</a></main>`,
    "/about": () => `<title>About us</title><main><h1>About us</h1><p>The clinic was founded by Dr ${now.founder}. We are ${now.people} people.</p><h2>In numbers</h2><p>Since 2011 we have treated 8,000 patients. Google reviews: 4.8.</p><h2>2014</h2><p>We start with implants.</p></main>`,
    "/care": () => `<title>Treatments</title><main><h1>Treatments</h1><h2>Cleaning</h2><p>A cleaning costs ${now.price} and takes 30 minutes.</p><h2>Implants</h2><p>An implant takes ${now.weeks} from the first visit to the finished tooth.</p><h2>Your first visit</h2><p>Call us, choose a time, and bring your old X-rays. The first check is free.</p></main>`,
  };
  const server = createServer((req, res) => { const page = pages[req.url!]; res.writeHead(page ? 200 : 404, { "content-type": "text/html" }); res.end(page?.() ?? ""); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const siteUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const config = parseConfig({ siteName: "Bright Smile Dental", siteUrl, about: "dental care", contact: { phone: "+910000000000" }, sources: [{ type: "website", start: `${siteUrl}/` }] }, ".", { secrets: false });
  return { config, change: () => Object.assign(now, changed), close: () => server.close() };
}
