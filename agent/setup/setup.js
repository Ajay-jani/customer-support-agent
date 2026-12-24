// The setup page. Everything from a website is inserted as text, never as HTML.
const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
const WHERE = {
  shopify: 'In Shopify, open Online Store, Themes, the "..." menu, Edit code. Open theme.liquid and paste this line just before </body>.',
  webflow: "In Webflow, open Site settings, Custom code, Footer code. Paste this line, save and publish.",
  wix: "In Wix, open Settings, Custom code, Add custom code. Paste this line, choose All pages and Body - end.",
  squarespace: "In Squarespace, open Settings, Advanced, Code injection. Paste this line in the Footer box.",
  nextjs: "Your website is built with Next.js. In app/layout.tsx, put the first line at the top and the second just before </body>. If someone else looks after your website, send it to them.",
  other: "Paste this line into the template that all your pages share, just before </body>. If someone else looks after your website, send it to them.",
};
let password = "", current = null, COPY = "";

class Locked extends Error {}
async function call(method, path, body) {
  let res;
  try { res = await fetch(`/api/setup/${path}`, { method, headers: { authorization: `Bearer ${password}`, ...(body && { "content-type": "application/json" }) }, body: body && JSON.stringify(body) }); }
  catch { throw new Error("The agent did not answer. Check that it is still running."); }
  if (res.ok && res.headers.get("content-type") === "application/zip") return res.blob();
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) throw new Locked(data.error);
  if (!res.ok) throw new Error(data.error || "Something went wrong. Please try again.");
  return data;
}
function say(id, text, kind = "good") { const box = $(id); box.hidden = !text; box.textContent = text; box.className = `say ${kind}`; }
function show(id) { for (const s of ["lock", "home", "site"]) $(s).hidden = s !== id; }
function locked(message) { sessionStorage.removeItem("setup"); password = ""; show("lock"); say("lock-say", message, "bad"); $("password").focus(); }
/** Runs one action: the button waits, and a problem is shown next to it. */
async function run(button, box, work) {
  button.disabled = true;
  say(box, "");
  try { await work(); } catch (e) { if (e instanceof Locked) locked(e.message); else say(box, e.message, "bad"); } finally { button.disabled = false; }
}

async function home() {
  const { sites, ai } = await call("GET", "sites");
  sessionStorage.setItem("setup", password);
  current = null;
  history.replaceState(null, "", "/setup");
  show("home");
  const on = ai.filter((a) => a.on);
  $("ai-sum").textContent = on.length ? `AI is on: ${on.map((a) => a.name).join(", ")}` : "AI is off, so the chat only quotes your pages";
  $("ai-list").replaceChildren(...ai.map((a) => Object.assign(document.createElement("li"), { textContent: !a.on ? `${a.name}: no key` : `${a.name}: ${a.limit == null ? "ready" : `${a.used} of ${a.limit} ${a.paid ? "paid" : "free"} calls used in 24 hours`}${a.ready ? "" : ", resting now"}` })));
  $("have").hidden = !sites.length;
  $("sites").replaceChildren(...sites.map((s) => {
    const li = document.createElement("li"), b = document.createElement(s.editable ? "button" : "p"), name = document.createElement("span"), where = document.createElement("span");
    name.textContent = s.siteName; where.textContent = s.siteUrl.replace(/^https?:\/\//, "") + (s.editable ? "" : " (set up with a file)"); where.className = "hint";
    if (s.editable) { b.type = "button"; b.onclick = () => run(b, "add-say", () => open(s.id)); }
    b.append(name, " ", where); li.append(b);
    return li;
  }));
}

function draw(site) {
  current = site;
  $("name").textContent = site.siteName;
  $("facts").textContent = `${site.siteUrl.replace(/^https?:\/\//, "")}: read ${site.pages} ${site.pages === 1 ? "page" : "pages"}${site.priced ? `, ${site.priced} with prices` : ""}${site.readAt ? `, ${new Date(site.readAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}` : ""}`;
  $("notes").replaceChildren(...site.notes.map((n) => Object.assign(document.createElement("p"), { className: "say warn", textContent: n })));
  $("notes").hidden = !site.notes.length;
  for (const k of ["siteName", "about", "accent"]) $(k).value = site[k];
  $("email").value = site.contact.email || ""; $("phone").value = site.contact.phone || ""; $("whatsapp").value = site.contact.whatsapp || ""; $("contactPage").value = site.contact.url || "";
  document.querySelectorAll(".q").forEach((q, i) => { q.value = site.suggestions[i] || ""; });
  const wordpress = site.platform === "wordpress";
  $("plugin").hidden = !wordpress; $("line").hidden = wordpress; $("local").hidden = !LOCAL;
  $("where").textContent = WHERE[site.platform] || WHERE.other;
  const line = `<script src="${location.origin}/widget.js" defer></script>`;
  $("code").textContent = site.platform === "nextjs" ? `import Script from "next/script";\n<Script src="${location.origin}/widget.js" />` : line;
  $("copy").textContent = COPY = site.platform === "nextjs" ? "Copy these two lines" : "Copy this line";
  $("missed").hidden = !site.unanswered.length;
  $("missed-list").replaceChildren(...site.unanswered.map((q) => Object.assign(document.createElement("li"), { textContent: q })));
}
const preview = () => { $("frame").src = `/setup/preview?site=${encodeURIComponent(current.id)}`; };

async function open(id) {
  draw(await call("GET", `sites/${id}`));
  for (const box of ["check-say", "edit-say", "keep-say"]) say(box, "");
  history.replaceState(null, "", `/setup?site=${id}`);
  show("site");
  scrollTo(0, 0);
  $("name").focus();
  preview();
}

$("lock-form").onsubmit = (e) => { e.preventDefault(); password = $("password").value; $("password").value = ""; run(e.submitter, "lock-say", home); };
$("add").onsubmit = (e) => {
  e.preventDefault();
  run(e.submitter, "add-say", async () => {
    try {
      let { site, job } = await call("POST", "sites", { address: $("address").value });
      if (job) $("reading").hidden = false;
      while (!site) {
        const state = await call("GET", `jobs/${job}`);
        if (state.error) throw new Error(state.error);
        $("progress").textContent = state.pages ? `Reading your website: ${state.pages} pages so far` : "Opening your website";
        site = state.done && state.site;
        if (!site) await wait(700);
      }
      $("address").value = "";
      await open(site);
    } finally { $("reading").hidden = true; }
  });
};
$("back").onclick = (e) => run(e.currentTarget, "keep-say", home);
$("copy").onclick = async () => {
  try { await navigator.clipboard.writeText($("code").textContent); $("copy").textContent = "Copied"; }
  catch { getSelection().selectAllChildren($("code")); $("copy").textContent = "Selected. Now press Ctrl+C or Cmd+C"; }
  setTimeout(() => { $("copy").textContent = COPY; }, 2500);
};
$("download").onclick = (e) => run(e.currentTarget, "check-say", async () => {
  const url = URL.createObjectURL(await call("POST", "wordpress", { agent: location.origin }));
  Object.assign(document.createElement("a"), { href: url, download: "site-support-agent.zip" }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
});
$("check").onclick = (e) => run(e.currentTarget, "check-say", async () => {
  const { installed } = await call("POST", `sites/${current.id}/installed`, { agent: location.origin });
  if (installed) say("check-say", "Yes. The chat is on your home page.");
  else say("check-say", "Not found on your home page yet. Save and publish your website, clear its cache if it has one, and check again.", "warn");
});
$("edit").onsubmit = (e) => {
  e.preventDefault();
  run(e.submitter, "edit-say", async () => {
    const value = (id) => $(id).value;
    draw(await call("PUT", `sites/${current.id}`, { siteName: value("siteName"), about: value("about"), accent: value("accent"), email: value("email"), phone: value("phone"), whatsapp: value("whatsapp"), contactPage: value("contactPage"), suggestions: [...document.querySelectorAll(".q")].map((q) => q.value) }));
    say("edit-say", "Saved. Your website shows this from the next page view.");
    preview();
  });
};
$("reread").onclick = (e) => run(e.currentTarget, "keep-say", async () => {
  const { id, readAt } = current;
  await call("POST", `sites/${id}/read`, {});
  say("keep-say", "Reading your website. This can take a few minutes.");
  for (let i = 0; i < 300; i++) {
    await wait(2000);
    const now = await call("GET", `sites/${id}`);
    if (current?.id !== id) return;
    if (now.readAt !== readAt) { draw(now); return say("keep-say", `Done. ${now.pages} pages read.`); }
    if (now.notes.some((n) => /did not work/.test(n))) { draw(now); throw new Error("Your website could not be read just now. The chat goes on with the previous copy."); }
  }
  throw new Error("This is taking very long. The chat goes on with the previous copy.");
});
$("remove").onclick = (e) => {
  const button = e.currentTarget;
  if (!confirm(`Remove the chat for ${current.siteName}? Its settings and question history are deleted.`)) return;
  run(button, "keep-say", async () => { await call("DELETE", `sites/${current.id}`); await home(); });
};

(async () => {
  // The start-up link carries the password after "#", which browsers never send to a server.
  password = decodeURIComponent(location.hash.slice(1)) || sessionStorage.getItem("setup") || "";
  const id = new URLSearchParams(location.search).get("site");
  if (!password) return locked("");
  try { await home(); if (id) await open(id); } catch (e) { e instanceof Locked ? locked(e.message) : show("home"), e instanceof Locked || say("add-say", e.message, "bad"); }
})();
