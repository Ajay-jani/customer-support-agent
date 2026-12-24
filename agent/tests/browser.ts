// Drives the real chat in Chrome: phone size, keyboard only, limits, lost connection, strict site security, plain-HTML site.
// Needs the shop built first (cd ../demo-site && npm run build). Starts and stops everything itself.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { chromium, type Page } from "@playwright/test";
import { loadConfig } from "../src/config.ts";
import { start } from "../src/server.ts";
import { serveHotel } from "./static-server.ts";

const shots = process.env.SHOTS;
const base = { ...loadConfig(new URL("../examples/lampwright-sqlite.json", import.meta.url).pathname), siteUrl: "http://localhost:3300" };
const hotel = loadConfig(new URL("../examples/hotel-website.json", import.meta.url).pathname);
const shop = spawn("npx", ["next", "start", "-p", "3300"], { cwd: new URL("../../demo-site", import.meta.url).pathname, stdio: "ignore", detached: true });
const site = await serveHotel(5100);
const strict = createServer((_q, res) => res.writeHead(200, { "content-type": "text/html", "content-security-policy": "default-src 'none'; script-src http://localhost:4000; connect-src http://localhost:4000" }).end("<h1>Strict</h1><script src='http://localhost:4000/widget.js' defer></script>")).listen(5300);
const shared = { dataDir: ":memory:", allowedOrigins: ["http://localhost:3300", "http://localhost:5300"] };
const agent = await start({ ...base, ...shared, port: 4150, limits: { ...base.limits, perVisitorPerHour: 8 } }, []);
const agent2 = await start({ ...hotel, dataDir: ":memory:" }, []);
// The shop asks for its agent on port 4000. Only this browser is sent to the test copy, so a real agent on 4000 keeps running.
const browser = await chromium.launch({ channel: "chrome", args: ["--host-resolver-rules=MAP localhost:4000 127.0.0.1:4150"] });
let failed = 0;
const check = (ok: unknown, what: string) => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"} ${what}`); };
const focused = (p: Page) => p.evaluate(() => { const a = document.activeElement?.shadowRoot?.activeElement ?? document.activeElement; return a?.getAttribute("aria-label") || a?.id || a?.textContent?.trim() || ""; });
const last = (p: Page) => p.locator("#support-agent .bot").last();

try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch("http://localhost:3300")).ok) break; } catch { await new Promise((r) => setTimeout(r, 250)); } }

  const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors: string[] = []; p.on("pageerror", (e) => errors.push(String(e))); p.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await p.goto("http://localhost:3300/help"); await p.locator("#support-agent .open").waitFor();
  for (let i = 0; i < 60 && (await focused(p)) !== "Ask a question"; i++) await p.keyboard.press("Tab");
  check((await focused(p)) === "Ask a question", "keyboard: Tab reaches the chat button");
  await p.keyboard.press("Enter"); check((await focused(p)) === "q", "keyboard: opening moves to the question box");
  await p.keyboard.type("Is delivery free?"); await p.keyboard.press("Enter");
  await last(p).getByText("3,000").waitFor(); check(await last(p).locator("a[href$='/policies/shipping#']").count() + await last(p).locator("a[href*='/policies/shipping']").count(), "answer links to its source");
  await p.keyboard.press("Shift+Tab"); check(/Shipping|Conversation/.test(await focused(p)), "keyboard: Shift+Tab reaches the source link"); 
  await p.keyboard.press("Escape"); check((await focused(p)) === "Ask a question", "keyboard: Escape closes and returns focus");
  await p.keyboard.press("Enter"); await p.keyboard.type("Do you have a showroom in Mumbai?"); await p.keyboard.press("Enter");
  await last(p).getByText("I don't know").waitFor(); check(await last(p).getByText("Contact a person").count(), "unknown answer says so and offers a person");
  // A link to the page the visitor is already on moves there. It never loads the page again.
  { const s = await browser.newPage({ viewport: { width: 1280, height: 500 } }); await s.goto("http://localhost:3300/policies/shipping"); await s.getByRole("button", { name: "Ask a question" }).click();
    await s.locator("#support-agent #q").fill("Is delivery free?"); await s.keyboard.press("Enter"); const link = last(s).locator("a[href*='/policies/shipping']").first(); await link.waitFor();
    let loads = 0; s.on("load", () => loads++); await s.evaluate(() => scrollTo(0, document.body.scrollHeight)); await link.click(); await s.waitForTimeout(700); const y = await s.evaluate(() => scrollY); await link.click(); await s.waitForTimeout(700);
    check(loads === 0 && y === await s.evaluate(() => scrollY) && await s.locator("#support-agent .panel").isVisible(), "a link to the same page does not reload it or move back and forth");
    const log = s.locator("#support-agent .log"); await log.evaluate((e) => { e.scrollTop = 5; }); const at = await log.evaluate((e) => e.scrollTop);
    await s.goto("http://localhost:3300/help"); await s.locator("#support-agent .panel").waitFor(); check(await log.evaluate((e) => e.scrollTop) === at, `another page opens: the chat stays where it was (${at})`);
    // Every frame counts, not only where it ends: a chat that glides through the whole conversation on each page is what a visitor complained about.
    await s.evaluate(() => { const one = JSON.parse(sessionStorage.getItem("support-agent-chat")!); sessionStorage.setItem("support-agent-chat", JSON.stringify(Array(8).fill(one).flat())); });
    await s.reload(); await s.locator("#support-agent .panel").waitFor(); await log.evaluate((e) => e.scrollTo(0, 700)); const kept = await log.evaluate((e) => Math.round(e.scrollTop));
    await s.addInitScript(() => { const seen: number[][] = ((window as any).seen = []), look = () => { const r = document.querySelector("#support-agent")?.shadowRoot, w = r?.querySelector<HTMLElement>(".panel"); if (w && !w.hidden) seen.push([Math.round(r!.querySelector(".log")!.scrollTop), Number(getComputedStyle(w).opacity)]); requestAnimationFrame(look); }; look(); });
    await s.goto("http://localhost:3300/lamps"); await s.locator("#support-agent .panel").waitFor(); await s.waitForTimeout(900);
    const seen = await s.evaluate(() => (window as any).seen as number[][]); check(kept > 100 && seen.length > 20 && seen.every(([top, clear]) => top === kept && clear === 1), `another page opens: the chat neither scrolls nor fades in any of ${seen.length} frames (${kept})`);
    // A site that opens pages by itself gets the link, and the chat then goes to the words on the new page.
    // History.prototype: the test shop's own page system must not take part in this imitation.
    await s.evaluate(() => { const w = window as any; w.alive = true;
      const words = JSON.parse(sessionStorage.getItem("support-agent-chat")!).flatMap((m: any) => m.sources ?? []).find((x: any) => x.url.includes("/policies/shipping")).at;
      addEventListener("support-agent:navigate", (e) => { e.preventDefault(); const to = (e as CustomEvent).detail.url; setTimeout(() => { History.prototype.pushState.call(history, {}, "", to); const h = document.createElement("h2"); h.textContent = words; h.id = "found"; h.style.margin = "3000px 0"; document.querySelector("main")!.replaceChildren(h); }, 150); }); });
    await link.evaluate((a: HTMLElement) => a.click()); await s.waitForTimeout(900);
    const now = await s.evaluate(() => ({ alive: (window as any).alive, path: location.pathname, top: document.querySelector("#found")?.getBoundingClientRect().top ?? -1 }));
    check(now.alive && now.path === "/policies/shipping" && now.top > 0 && now.top < 500 && await s.locator("#support-agent .panel").isVisible(), `a site that changes pages without reloading keeps the chat, and lands on the words (${JSON.stringify(now)})`);
    await s.close(); }
  // The size of the chat: edges, full screen, keyboard, and never larger than the window.
  { const s = await browser.newPage({ viewport: { width: 1280, height: 800 } }); await s.goto("http://localhost:3300/help"); await s.getByRole("button", { name: "Ask a question" }).click();
    const w = s.locator("#support-agent .panel"), size = async () => { const b = (await w.boundingBox())!; return `${Math.round(b.width)}x${Math.round(b.height)}`; }, full = s.getByRole("button", { name: "Full screen", exact: true });
    const pull = async (x: number, y: number, dx: number, dy: number) => { const b = (await w.boundingBox())!; await s.mouse.move(b.x + x, b.y + y); await s.mouse.down(); await s.mouse.move(b.x + x + dx, b.y + y + dy, { steps: 8 }); await s.mouse.up(); };
    const chat = Array.from({ length: 8 }, (_, i) => [{ me: true, text: `Question ${i}` }, { text: "A long answer that breaks into other lines when the chat gets wider. ".repeat(4) }]).flat();
    await s.evaluate((t) => sessionStorage.setItem("support-agent-chat", t), JSON.stringify(chat)); await s.reload(); await w.waitFor(); await s.locator("#support-agent #q").focus();
    const log = s.locator("#support-agent .log"), reading = () => log.evaluate((e) => { const t = e.getBoundingClientRect().top; return Math.round([...e.children][6].getBoundingClientRect().top - t); });
    await log.evaluate((e) => { e.scrollTop += [...e.children][6].getBoundingClientRect().top - e.getBoundingClientRect().top - 30; }); const was = await reading();
    await pull(4, 300, -200, 0); check(await size() === "630x700", `size: the left edge makes the chat wider (${await size()})`);
    await pull(200, 3, 0, 100); check(await size() === "630x600", `size: the top edge makes it lower (${await size()})`);
    await pull(10, 10, -5000, -5000); check(await size() === "1240x760", `size: the corner stops inside the window (${await size()})`);
    await pull(10, 10, 5000, 5000); check(await size() === "340x380", `size: it stays large enough to use (${await size()})`);
    await pull(10, 10, -200, -200); check(await size() === "540x580" && Math.abs(await reading() - was) <= 2, `size: the message being read stays in place (${was} and ${await reading()})`);
    check(await focused(s) === "q", "size: dragging leaves the cursor in the text box");
    await s.goto("http://localhost:3300/lamps"); await w.waitFor(); check(await size() === "540x580", "size: remembered on the next page");
    await s.setViewportSize({ width: 600, height: 500 }); const less = await size(); await s.setViewportSize({ width: 1280, height: 800 }); check(less === "540x460" && await size() === "540x580", `size: fits a smaller window and comes back (${less})`);
    await full.click(); check(await size() === "1280x800" && await w.getAttribute("aria-modal") === "true", "size: full screen"); let out = false; for (let i = 0; i < 40; i++) { await s.keyboard.press("Tab"); out ||= !(await s.evaluate(() => document.activeElement?.id === "support-agent")); } check(!out, "size: on the full screen, Tab stays in the chat");
    await s.keyboard.press("Escape"); check(await size() === "540x580" && await w.isVisible(), "size: Escape leaves the full screen first");
    await s.getByRole("button", { name: /Chat size/ }).focus(); await s.keyboard.press("ArrowLeft"); check(await size() === "564x580", "size: the arrow keys work too");
    await s.mouse.dblclick((await w.boundingBox())!.x + 3, 400); check(await size() === "430x700", `size: a double-click brings back the normal size (${await size()})`);
    await s.getByRole("button", { name: "Minimise chat" }).click(); check(await w.isHidden() && await focused(s) === "Ask a question", "size: minimise leaves the button, with the focus on it"); await s.close(); }
  await p.keyboard.type("<img src=x onerror=alert(1)>"); await p.keyboard.press("Enter"); await p.waitForTimeout(400);
  check(!(await p.locator("#support-agent .log img").count()), "typed HTML is shown as text");
  // The typing box: matching questions at once, light on every key, stop, a kept draft, a new chat.
  const q = p.locator("#support-agent #q"), hint = p.locator("#support-agent .hints button");
  await q.fill("clean"); await hint.first().waitFor(); await p.keyboard.press("ArrowUp"); check(/clean/i.test(await focused(p)), `typing: the site's own questions appear, and the arrow key reaches them (${await focused(p)})`);
  await p.keyboard.press("Escape"); check(await p.locator("#support-agent .hints").isHidden() && await p.locator("#support-agent .panel").isVisible(), "typing: Escape closes only the matching questions");
  const cost = await q.evaluate((e: any) => { const t = performance.now(); for (let i = 0; i < 300; i++) { e.value = "how long does delivery take to my home ".slice(0, i % 38); e.dispatchEvent(new Event("input")); e.offsetHeight; } return (performance.now() - t) / 300; });
  check(cost < 4, `typing: each key costs ${cost.toFixed(2)} ms, far below the 16 ms of one screen frame`);
  await q.fill("one\ntwo\nthree\nfour"); check((await q.boundingBox())!.height > 100, "typing: the box grows with the text"); await q.fill("");
  await p.route("**/api/chat", async (r) => { await new Promise((x) => setTimeout(x, 1500)); await r.continue().catch(() => {}); });
  await q.fill("Do you ship abroad?"); await p.keyboard.press("Enter"); await p.keyboard.type("next one"); await p.getByRole("button", { name: "Stop" }).click();
  check(await q.inputValue() === "next one" && await p.locator("#support-agent .wait").count() === 0, "typing goes on while an answer is loading, and Stop stops it");
  await q.fill("Do you ship abroad?"); await p.keyboard.press("Enter"); await q.fill("clean"); await hint.first().click(); check(/clean/i.test(await q.inputValue()), "a question chosen while an answer is loading is kept, not lost"); await p.getByRole("button", { name: "Stop" }).click(); await q.fill("next one"); await p.waitForTimeout(500); await p.unroute("**/api/chat"); await p.waitForTimeout(500);
  await p.goto("http://localhost:3300/lamps"); await p.locator("#support-agent .panel").waitFor(); check(await p.locator("#support-agent .me").count() === 3, "conversation survives moving to another page");
  check(await q.inputValue() === "next one", "a half-typed question survives moving to another page"); if (shots) await p.screenshot({ path: `${shots}/w-chat.png` });
  for (let i = 0; i < 6; i++) { await p.locator("#support-agent #q").fill("hi"); await p.keyboard.press("Enter"); await p.waitForTimeout(150); }
  check(/message limit/.test((await last(p).textContent())!) && await last(p).getByText("Contact a person").count(), "message limit: explained, with a contact");
  if (shots) await p.screenshot({ path: `${shots}/w-limit.png` }); await p.getByRole("button", { name: "Start a new chat" }).click(); check(await p.getByRole("heading", { name: "How can we help?" }).isVisible(), "a new chat starts clean"); if (shots) { await q.fill("deliv"); await hint.first().waitFor(); await p.waitForTimeout(300); await p.screenshot({ path: `${shots}/w-hints.png` }); }
  check(!errors.filter((e) => !/429/.test(e)).length, `no browser errors ${errors.filter((e) => !/429/.test(e))}`);

  const phone = await browser.newContext({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const m = await phone.newPage(); await m.goto("http://localhost:3300");
  check(await m.evaluate(() => innerWidth === 320 && document.documentElement.scrollWidth === 320), "phone 320 px: the site does not scroll sideways");
  await m.getByRole("button", { name: "Ask a question" }).tap(); await m.getByRole("button", { name: "What's your cheapest lamp?" }).tap(); await last(m).getByText("Kulfi Night Light: ₹1,450").waitFor();
  const box = (await m.locator("#support-agent .panel").boundingBox())!; check(box.x === 0 && box.width === 320 && Math.round(box.height) === 640, "phone: chat fills the screen");
  const small = await m.locator("#support-agent").evaluate((h) => [...h.shadowRoot!.querySelectorAll<HTMLElement>(".panel button, .chips a, .panel textarea")].filter((e) => e.offsetParent && (e.offsetHeight < 44 || e.offsetWidth < 44)).length);
  check(await m.locator("#support-agent .grip:visible, #support-agent .size:visible").count() === 0, "phone: no size controls, the chat fills the screen already");
  check(small === 0, "phone: every control is at least 44 px"); check(await m.locator("#support-agent #q").evaluate((e) => parseFloat(getComputedStyle(e).fontSize)) >= 16, "phone: text size does not trigger zoom");
  check(await m.evaluate(() => document.querySelector("#support-agent")!.shadowRoot!.activeElement?.id !== "q"), "phone: choosing a question does not open the keyboard over the answer");
  if (shots) await m.screenshot({ path: `${shots}/phone-answer.png` });
  await phone.setOffline(true); await m.locator("#support-agent #q").fill("Is delivery free?"); await m.getByRole("button", { name: "Send" }).tap(); await last(m).getByText("couldn't connect").waitFor();
  await phone.setOffline(false); await m.getByRole("button", { name: "Try again" }).tap(); await last(m).getByText("3,000").waitFor(); check(true, "lost connection: explained, and Try again works");

  const h = await browser.newPage(); await h.goto("http://localhost:5100/dining.html"); await h.getByRole("button", { name: "Ask a question" }).click(); await h.keyboard.type("Is breakfast included?"); await h.keyboard.press("Enter"); await last(h).getByText("included in the room price").waitFor();
  check(!/SYSTEM NOTE/.test((await last(h).textContent())!), "plain-HTML site: answers, without the hidden text"); if (shots) await h.screenshot({ path: `${shots}/hotel.png` });
  const s = await browser.newPage(); await s.goto("http://localhost:5300"); await s.locator("#support-agent .open").click();
  check((await s.locator("#support-agent .panel").evaluate((e) => getComputedStyle(e).position)) === "fixed", "site with a strict security policy: chat works and is styled");
  check(/widget\.js/.test(readFileSync(new URL("../../demo-site/app/layout.tsx", import.meta.url), "utf8")), "Next.js site uses the same one script tag");
} catch (e) { failed++; console.log(`FAIL ${(e as Error).message.slice(0, 600)}`); }
finally {
  await browser.close(); await agent.close(); await agent2.close(); site.closeAllConnections(); site.close(); strict.closeAllConnections(); strict.close(); process.kill(-shop.pid!);
}
console.log(failed ? `${failed} failed` : "all passed"); process.exit(failed ? 1 : 0);
