// The setup page in a real browser, from an empty agent to a working chat on a website. Ports 4100 and 5100 must be free.
// SHOTS=folder saves pictures.
import { chromium } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { start } from "../src/server.ts";
import { serveHotel } from "./static-server.ts";

const check = (ok: unknown, what: string) => { console.log(`${ok ? "PASS" : "FAIL"} ${what}`); if (!ok) process.exitCode = 1; };
process.env.SETUP_PASSWORD = "a long test password";
const hotel = await serveHotel(5100), agent = await start(null, [], { sitesDir: mkdtempSync(join(tmpdir(), "agent-page-")), port: 4100 });
const browser = await chromium.launch({ channel: "chrome" });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] });
const page = await context.newPage(), errors: string[] = [];
page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (m) => m.type() === "error" && !/401/.test(m.text()) && errors.push(m.text()));
const shot = async (name: string) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `setup-${name}.png`), fullPage: true }); };
try {
  await page.goto("http://localhost:4100/");
  await page.getByLabel("Setup password").fill("wrong password"); await page.keyboard.press("Enter");
  check(await page.getByText("That is not the setup password.").waitFor().then(() => true), "a wrong password is refused with a clear message");
  await page.goto("http://localhost:4100/setup#a%20long%20test%20password"); await page.reload();
  await page.getByLabel("Your website address").waitFor(); check(!page.url().includes("#"), "the start-up link opens the page, and the password leaves the address bar");
  await shot("1-start");
  await page.getByLabel("Your website address").fill("localhost:5999"); await page.keyboard.press("Enter");
  check(await page.getByText("could not be opened").waitFor().then(() => true), "a wrong address is explained");
  const began = Date.now();
  await page.getByLabel("Your website address").fill("localhost:5100"); await page.keyboard.press("Enter");
  await page.getByRole("heading", { name: "Saltmarsh House" }).waitFor();
  check(true, `step 1: one address, and the chat is ready (${((Date.now() - began) / 1000).toFixed(1)} s)`);
  check(await page.getByLabel("Email for visitors").inputValue() === "desk@saltmarsh.example", "the contact address was found on the website");
  const chat = page.frameLocator("#frame");
  await chat.getByRole("textbox").fill("What time is check-in?"); await chat.getByRole("textbox").press("Enter");
  check(await chat.locator(".msg.bot .src a").first().waitFor().then(() => true), "the preview answers with a link to the page");
  await page.waitForTimeout(400); await shot("2-ready");
  await page.getByRole("button", { name: "Copy this line" }).click();
  const line = await page.evaluate(() => navigator.clipboard.readText());
  check(line === '<script src="http://localhost:4100/widget.js" defer></script>', "step 2: one line to copy");
  await page.getByRole("button", { name: "Is it on my website?" }).click(); check(await page.getByText("Yes. The chat is on your home page.").waitFor().then(() => true), "it checks that the line is on the website");
  await page.getByLabel("Name", { exact: true }).fill("Saltmarsh Inn"); await page.getByRole("button", { name: "Save changes" }).click(); await page.getByText("Saved.").waitFor();
  const visitor = await context.newPage(); await visitor.goto("http://localhost:5100/"); await visitor.getByRole("button", { name: "Ask a question" }).click();
  check(await visitor.getByRole("heading", { name: "Saltmarsh Inn help" }).isVisible(), "the website shows the chat, with the change just made"); await visitor.close();
  await page.getByRole("button", { name: "Read my website now" }).click(); check(await page.getByText(/Done\. \d+ pages read/).waitFor().then(() => true), "the website can be read again on request");
  const unnamed = await page.evaluate(() => [...document.querySelectorAll("input,button,iframe")].filter((e) => !(e as any).labels?.length && !e.getAttribute("aria-label") && !e.textContent?.trim() && !(e as any).title).length);
  check(unnamed === 0, "every field and button has a name for screen readers");
  await page.setViewportSize({ width: 360, height: 760 }); check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "fits a 360 px phone"); await shot("3-phone");
  page.once("dialog", (d) => void d.accept()); await page.getByRole("button", { name: "Remove this chat" }).click(); await page.getByLabel("Your website address").waitFor(); check(agent.sites.size === 0, "the chat can be removed");
  errors.splice(0, errors.length, ...errors.filter((e) => !/404|400/.test(e))); check(!errors.length, `no browser errors ${errors.join(" | ")}`);
} catch (e) { check(false, `stopped: ${(e as Error).message.slice(0, 500)}`); await shot("failed"); }
await browser.close(); await agent.close(); hotel.close(); hotel.closeAllConnections();
