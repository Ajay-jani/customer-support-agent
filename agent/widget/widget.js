/* Customer support chat. One file, no dependencies. Add to any page:
   <script src="https://YOUR-AGENT/widget.js" defer></script>
   Lives in a shadow root, so the site's styles and the chat's styles cannot affect each other. The host element itself is
   still part of the page, so its own styles need !important to win over rules such as "div { font-size: 9px }". */
(() => {
  const script = document.currentScript;
  if (!script || window.__supportAgent) return;
  window.__supportAgent = true;
  // The agent recognises the website by its address. "?site=" is only needed to show the chat somewhere else, as the setup page does.
  const { origin: api, search } = new URL(script.src);
  const query = search.includes("site=") ? search : "";

  const STYLE = `
  :host{all:initial!important;--accent:#1f4b43;--on-accent:#fff;--ink:#17211f;--soft:#5a6764;--line:#dde2e0;--panel:#fff;--quiet:#f2f4f3;--edge:#8d9996;color-scheme:light!important;
    font:400 16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif!important;color:var(--ink)!important}
  @media(prefers-color-scheme:dark){:host([data-theme=auto]){--ink:#eef2f1;--soft:#a9b5b2;--line:#34403d;--panel:#171e1c;--quiet:#232c2a;--edge:#71807c;color-scheme:dark!important}}
  *{box-sizing:border-box;margin:0}
  button,textarea{font:inherit;color:inherit}
  button{cursor:pointer;-webkit-tap-highlight-color:transparent}
  :focus-visible{outline:2px solid var(--ink);outline-offset:2px}
  [hidden]{display:none!important}
  svg{width:20px;height:20px;flex:none}
  .open{position:fixed;right:max(20px,env(safe-area-inset-right));bottom:max(20px,env(safe-area-inset-bottom));z-index:2147483000;display:flex;align-items:center;gap:10px;
    min-height:52px;padding:0 20px 0 16px;border:0;border-radius:26px;background:var(--accent);color:var(--on-accent);font-weight:600;box-shadow:0 1px 2px #0003,0 8px 24px #0000002e;transition:transform .16s ease-out}
  .open:hover{transform:translateY(-2px)}
  .panel{position:fixed;right:20px;bottom:20px;z-index:2147483001;width:min(var(--w,430px),calc(100vw - 40px));height:min(var(--h,700px),calc(100dvh - 40px));display:flex;flex-direction:column;
    background:var(--panel);border-radius:22px;overflow:hidden;box-shadow:0 0 0 1px #00000014,0 20px 60px #00000033;transform-origin:100% 100%}
  header{display:flex;align-items:center;gap:4px;padding:12px 10px 8px 20px}
  header div{flex:1;min-width:0}
  h2{font-size:16px;line-height:1.3;font-weight:650}
  header p{font-size:14px;line-height:1.35;color:var(--soft)}
  .x{width:44px;height:44px;flex:none;border:0;border-radius:50%;background:transparent;color:var(--soft);display:grid;place-items:center}
  .x:hover{background:var(--quiet);color:var(--ink)}
  /* The edges a visitor can drag. The chat stands in the bottom right corner, so it grows up and to the left. */
  .grip{position:absolute;z-index:1;border:0;padding:0;background:none;touch-action:none}
  .grip.w{left:0;top:26px;bottom:26px;width:8px;cursor:ew-resize}
  .grip.n{top:0;left:26px;right:26px;height:8px;cursor:ns-resize}
  .grip.nw{left:0;top:0;width:26px;height:26px;cursor:nwse-resize;border-radius:22px 0 8px}
  .grip.nw::after{content:"";position:absolute;left:6px;top:6px;width:13px;height:13px;border:solid var(--edge);border-width:2px 0 0 2px;border-radius:14px 0 0}
  .grip.w:hover,.grip.n:hover,.sizing .grip.w,.sizing .grip.n{background:var(--line)}
  .grip.nw:hover::after,.sizing .grip.nw::after{border-color:var(--ink)}
  @media(pointer:coarse){.grip.w{width:16px}.grip.n{height:14px}.grip.nw{width:44px;height:44px}}
  .sizing{user-select:none;-webkit-user-select:none}
  .full{inset:0;width:100%;height:var(--vh,100dvh);top:var(--vt,0);bottom:auto;border-radius:0}
  .full .grip{display:none}
  /* Long lines are tiring to read, so on the full screen the conversation stays a column in the middle. */
  .full .log{padding-inline:max(20px,calc(50% - 380px))}
  .full form{padding-inline:max(12px,calc(50% - 396px))}
  .full .hints{left:max(12px,calc(50% - 396px));right:max(12px,calc(50% - 396px))}
  .log{flex:1;overflow-y:auto;overscroll-behavior:contain;padding:12px 20px 24px;display:flex;flex-direction:column;gap:18px}
  .log:focus-visible{outline-offset:-3px}
  .hello{margin-top:auto;display:grid;gap:8px}
  h3{font-size:27px;line-height:1.15;font-weight:600;letter-spacing:-.02em;text-wrap:balance}
  .hello p{color:var(--soft);text-wrap:pretty}
  .hello .chips{margin-top:14px;display:grid;gap:0}
  .hello .chips>*{border:0;border-top:1px solid var(--line);border-radius:0;padding:10px 2px;width:100%;justify-content:space-between;gap:12px;font-size:16px}
  .hello .chips>*:hover{background:linear-gradient(90deg,var(--quiet),transparent)}
  .msg{white-space:pre-line;overflow-wrap:anywhere}
  .me{align-self:flex-end;max-width:85%;background:var(--quiet);padding:10px 16px;border-radius:20px 20px 6px 20px}
  .bot{align-self:stretch}
  .how{display:block;font-size:14px;color:var(--soft);margin-bottom:4px}
  .src{margin-top:12px;padding:0;list-style:none;display:flex;flex-wrap:wrap;gap:8px;font-size:14px;white-space:normal}
  .src li{max-width:100%}
  .src a{display:flex;align-items:center;gap:7px;min-height:36px;padding:5px 13px 5px 10px;border-radius:18px;background:var(--quiet);color:inherit;text-decoration:none;line-height:1.3}
  .src a:hover{text-decoration:underline;text-underline-offset:3px}
  .src svg{width:15px;height:15px;color:var(--soft)}
  .chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px;white-space:normal}
  .chips>*{min-height:44px;display:inline-flex;align-items:center;padding:6px 16px;border:1px solid var(--line);border-radius:22px;background:transparent;color:inherit;text-align:left;text-decoration:none;font-size:15px;line-height:1.3}
  .chips>*:hover{border-color:var(--edge)}
  .chips .main{background:var(--accent);border-color:var(--accent);color:var(--on-accent);font-weight:600}
  .chips svg{width:17px;height:17px;color:var(--soft)}
  .wait{color:var(--soft)}
  form{position:relative;padding:0 12px}
  .box{border:1px solid var(--edge);border-radius:22px;background:var(--panel);box-shadow:0 1px 2px #0000000d,0 6px 18px #0000000f;cursor:text}
  .box:focus-within{border-color:var(--ink);box-shadow:0 0 0 1px var(--ink),0 6px 18px #00000014}
  textarea{display:block;width:100%;resize:none;border:0;outline:0;background:transparent;padding:14px 18px 4px;min-height:44px;max-height:170px;field-sizing:content;line-height:25px;font-size:17px;letter-spacing:-.005em;caret-color:var(--ink);scrollbar-width:thin}
  textarea:focus-visible{outline:0} /* the rounded box around it shows the focus */
  textarea::placeholder{color:var(--soft);opacity:1}
  .tools{display:flex;align-items:center;gap:8px;padding:2px 7px 7px 18px}
  .tip{flex:1;min-width:0;font-size:14px;color:var(--soft)}
  .send{width:44px;height:44px;flex:none;border:0;border-radius:50%;background:var(--accent);color:var(--on-accent);display:grid;place-items:center;transition:transform .12s ease-out,background-color .12s,color .12s}
  .send:active{transform:scale(.93)}
  .send[aria-disabled=true]{background:var(--quiet);color:var(--soft);cursor:default;transform:none}
  .hints{position:absolute;left:12px;right:12px;bottom:calc(100% + 8px);padding:6px;border-radius:18px;background:var(--panel);box-shadow:0 0 0 1px var(--line),0 -6px 26px #0000001f;display:grid}
  .hints button{display:flex;align-items:center;gap:10px;min-height:44px;padding:8px 12px;border:0;border-radius:13px;background:none;text-align:left;font-size:15.5px;line-height:1.3}
  .hints button:hover,.hints button:focus-visible{background:var(--quiet);outline-offset:-2px}
  .hints svg{width:16px;height:16px;color:var(--soft)}
  .note{padding:9px 20px 13px;font-size:13px;line-height:1.4;color:var(--soft);text-align:center;text-wrap:balance}
  .sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
  @media(max-width:520px){.grip,.size{display:none}.panel{inset:0;width:100%;height:var(--vh,100dvh);top:var(--vt,0);bottom:auto;border-radius:0}header{padding-top:max(12px,env(safe-area-inset-top))}.note{padding-bottom:max(12px,env(safe-area-inset-bottom))}}
  @media(max-height:480px){.note{display:none}form{padding-bottom:10px}.hello p{display:none}}
  @media(prefers-reduced-motion:no-preference){
    /* Only what the visitor just did may move: opening the chat, or sending a question. Never the chat on a new page. */
    .panel.opening{animation:in .2s cubic-bezier(.2,.8,.3,1)}@keyframes in{from{opacity:0;transform:translateY(14px) scale(.97)}}
    .me.new{animation:up .18s ease-out}@keyframes up{from{opacity:0;transform:translateY(8px)}}
    /* A finished answer is uncovered from top to bottom, so it reads as if it were being written. */
    .fresh{mask:linear-gradient(#000 60%,#0000) 0 0/100% 300% no-repeat;animation:show .6s ease-out}@keyframes show{from{mask-position:0 100%}}
    .wait span:first-child{background:linear-gradient(90deg,var(--soft) 35%,var(--line) 50%,var(--soft) 65%) 0 0/300% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:glow 1.6s linear infinite}@keyframes glow{from{background-position:100% 0}to{background-position:0 0}}
  }
  @media(forced-colors:active){.panel,.open,.send,.me,.hints{border:1px solid}.box:focus-within{outline:3px solid Highlight}.wait span:first-child{color:CanvasText}}`;

  // Built with DOM calls only: replies are always inserted as text, so nothing in them can run as code.
  const el = (tag, props = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) if (v != null) k in node && k !== "role" ? (node[k] = v) : node.setAttribute(k, v);
    node.append(...children.filter((c) => c != null));
    return node;
  };
  const icon = (d) => {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    svg.append(path);
    return svg;
  };
  // Storage throws when a browser blocks it. The chat still works; it just forgets when the page changes.
  const memory = {};
  const storage = (kind) => ({
    get(k) { try { return window[kind].getItem(k); } catch { return memory[k] ?? null; } },
    set(k, v) { memory[k] = v; try { window[kind].setItem(k, v); } catch {} },
  });
  const local = storage("localStorage"), session = storage("sessionStorage");
  const safeLink = (href) => { try { const u = new URL(href); return /^https?:$/.test(u.protocol) ? u.href : null; } catch { return null; } };

  const calm = () => matchMedia("(prefers-reduced-motion:reduce)").matches;
  const small = () => matchMedia("(max-width:520px)").matches;
  const same = (s) => s.replace(/\s+/g, " ").trim().toLowerCase();
  /** The address, plus the words to jump to. Browsers scroll to the text after ":~:text=" by themselves; old ones ignore it. */
  function linkTo(s) {
    const u = new URL(s.url);
    if (!s.at) return u.href;
    let words = s.at.trim();
    while (words.length > 90 && words.includes(" ")) words = words.slice(0, words.lastIndexOf(" "));
    // An id on the whole page only leads to its top.
    const place = /^#(main|content|root|app)?$/i.test(u.hash) ? "" : u.hash.slice(1);
    u.hash = "";
    return `${u.href.replace(/#$/, "")}#${place}:~:text=${encodeURIComponent(words).replace(/-/g, "%2D")}`;
  }
  /** Does this link lead to the page the visitor is already on? */
  const isHere = (s) => { const u = new URL(s.url), path = (p) => p.replace(/\/$/, ""); return u.origin === location.origin && path(u.pathname) === path(location.pathname) && u.search === location.search; };
  /** The same words on the page the visitor is looking at now. */
  function placeHere(s) {
    if (!s.at || !isHere(s)) return null;
    const holds = [...document.querySelectorAll("summary,h1,h2,h3,h4,h5,h6,dt,button,[role=heading]")].filter((n) => same(n.textContent) === same(s.at));
    return holds.find((n) => n.getClientRects().length) || null;
  }

  /** Unfolds the question a visitor came for, also after the link opened another page. */
  const unfold = (place) => { const folded = place && place.closest("details"); if (folded) folded.open = true; };
  const awaited = session.get("support-agent-place");
  if (awaited) {
    session.set("support-agent-place", "");
    try { unfold(placeHere(JSON.parse(awaited))); } catch {}
  }

  function onAccent(hex) {
    const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "#101614" : "#fff";
  }

  function mount(config) {
    let visitor = local.get("support-agent-visitor");
    if (!visitor) local.set("support-agent-visitor", (visitor = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, "0")).join("")));
    let transcript = [];
    try { transcript = JSON.parse(session.get(`support-agent-chat${query}`)) || []; } catch {}
    let latest = null; // the question sent just now
    let busy = null, fresh = false; // busy: the request being answered. fresh: forget the earlier questions.

    const host = el("div", { id: "support-agent" });
    host.dataset.theme = script.dataset.theme || "light";
    host.style.setProperty("--accent", config.accent);
    host.style.setProperty("--on-accent", onAccent(config.accent));
    const root = host.attachShadow({ mode: "open" });
    // A constructed stylesheet is allowed even on sites whose security policy blocks inline styles.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(STYLE);
    root.adoptedStyleSheets = [sheet];

    const opener = el("button", { className: "open", type: "button", "aria-expanded": "false", "aria-haspopup": "dialog" }, icon("M21 12a8 8 0 0 1-8 8H4l2-3.2A8 8 0 1 1 21 12Z"), "Ask a question");
    const close = el("button", { className: "x", type: "button", "aria-label": "Minimise chat", title: "Minimise" }, icon("M6 12h12"));
    const BIGGER = "M15 4h5v5M9 20H4v-5M20 4l-6 6M4 20l6-6", SMALLER = "M19 10h-5V5M5 14h5v5M14 10l6-6M10 14l-6 6";
    const size = el("button", { className: "x size", type: "button" });
    const corner = el("button", { className: "grip nw", type: "button", "aria-label": "Chat size: change it with the arrow keys", title: "Drag to resize. Double-click for the normal size." });
    const grips = [corner, el("div", { className: "grip w" }), el("div", { className: "grip n" })];
    const again = el("button", { className: "x", type: "button", "aria-label": "Start a new chat", title: "New chat" }, icon("M12 20h8M16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1 1-4Z"));
    const log = el("div", { className: "log", role: "log", "aria-label": "Conversation", tabIndex: 0 });
    const input = el("textarea", { id: "q", rows: 1, maxLength: config.maxCharacters, placeholder: "Ask a question", autocomplete: "off", enterKeyHint: "send" });
    const SEND = "M12 19V5M6 11l6-6 6 6", STOP = "M8 8h8v8H8Z";
    const sendButton = el("button", { className: "send", type: "submit", "aria-label": "Send" }, icon(SEND));
    const tip = el("span", { className: "tip" }), hints = el("div", { className: "hints", role: "group", "aria-label": "Matching questions", hidden: true }), status = el("span", { className: "sr", role: "status" });
    const box = el("div", { className: "box" }, el("label", { className: "sr", htmlFor: "q" }, "Your question"), input, el("div", { className: "tools" }, tip, sendButton));
    const form = el("form", {}, hints, box, status);
    const note = el("p", { className: "note", role: "status" });
    const NOTE = "Automated answers from this website. Please don't share personal or payment details.";
    note.textContent = NOTE;
    const panel = el("div", { className: "panel", role: "dialog", "aria-labelledby": "t", hidden: true },
      el("header", {}, el("div", {}, el("h2", { id: "t" }, `${config.siteName} help`), el("p", {}, "Answers from this website, with links")), again, size, close), log, form, note, ...grips);
    root.append(opener, panel);
    document.body.append(host);

    const save = () => session.set(`support-agent-chat${query}`, JSON.stringify(transcript.slice(-30)));
    const contactLinks = (c) => el("div", { className: "chips" },
      c.url && safeLink(c.url) ? el("a", { className: "main", href: safeLink(c.url) }, "Contact a person") : null,
      c.email ? el("a", { href: `mailto:${c.email}` }, c.email) : null,
      c.whatsapp ? el("a", { href: `https://wa.me/${c.whatsapp.replace(/\D/g, "")}`, target: "_blank", rel: "noopener" }, "WhatsApp") : null,
      c.phone ? el("a", { href: `tel:${c.phone.replace(/[^\d+]/g, "")}` }, c.phone) : null);

    /** Glides inside the conversation. Only for a question sent or an answer received just now. */
    const moveTo = (top) => log.scrollTo({ top, behavior: calm() ? "instant" : "smooth" });

    function draw(m) {
      if (m.me) return void log.append(el("div", { className: m === latest ? "msg me new" : "msg me" }, el("span", { className: "sr" }, "You: "), m.text));
      const node = el("div", { className: "msg bot" });
      const how = { quote: "Quoted from the website", calculated: "Worked out from the listed prices" }[m.how];
      if (how) node.append(el("span", { className: "how" }, how));
      node.append(el("span", {}, m.text));
      const links = (m.sources || []).filter((s) => safeLink(s.url));
      if (links.length) node.append(el("ul", { className: "src", "aria-label": "Sources" }, ...links.map((s) => el("li", {}, sourceLink(s)))));
      if (m.contact) node.append(contactLinks(m.contact));
      if (m.suggestions && m.suggestions.length) node.append(chipsFor(m.suggestions));
      if (m.retry) {
        const retry = el("button", { type: "button" }, "Try again");
        retry.onclick = () => { transcript = transcript.filter((x) => x !== m); node.remove(); (touch ? log : input).focus(); ask(m.retry, true); };
        node.append(el("div", { className: "chips" }, retry));
      }
      log.append(node);
      return node;
    }
    // On a phone, focusing the text box opens the keyboard on top of the answer, so the conversation gets the focus there.
    const touch = matchMedia("(pointer:coarse)").matches;
    function choose(q) {
      // An answer is still on its way: keep the chosen question, ready to be sent.
      if (busy) { input.value = q; typed(); return input.focus(); }
      (touch ? log : input).focus();
      ask(q);
    }
    // Gliding is pleasant over a short way. Over a whole page it only makes people dizzy.
    const glide = (way) => (calm() || Math.abs(way) > innerHeight * 1.5 ? "instant" : "smooth");
    /** Brings the words a visitor came for into view and marks them for a moment. */
    function show(place, behavior) {
      unfold(place);
      if (place.tabIndex < 0) place.tabIndex = -1;
      place.focus({ preventScroll: true });
      place.scrollIntoView({ block: "center", behavior });
      place.animate([{ backgroundColor: `${config.accent}66` }, { backgroundColor: `${config.accent}66`, offset: 0.6 }, { backgroundColor: `${config.accent}00` }], 2200);
    }
    /** The site is opening the page itself: go to the words as soon as they are there, before the visitor sees the top of the page. */
    let arriving = null;
    function arrive(s) {
      if (arriving) arriving.disconnect();
      const watch = (arriving = new MutationObserver(() => { const place = placeHere(s); if (place) { watch.disconnect(); show(place, "instant"); } }));
      watch.observe(document.body, { childList: true, subtree: true });
      setTimeout(() => watch.disconnect(), 5000);
    }
    function sourceLink(s) {
      const a = el("a", { href: linkTo(s) }, icon("M10 14 20 4M14 4h6v6M18 14v6H4V6h6"), s.title);
      a.onclick = (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
        const place = placeHere(s);
        // On a phone the chat covers the whole page, so it steps aside to show what was asked for.
        if (small()) toggle(false, false); else if (isFull()) setFull(false);
        if (!place) {
          if (!isHere(s)) {
            // A site that changes pages without reloading (Next.js, React, Vue) can open the link itself. Then the chat never leaves the screen.
            const u = new URL(s.url);
            if (u.origin === location.origin && !dispatchEvent(new CustomEvent("support-agent:navigate", { cancelable: true, detail: { url: u.pathname + u.search + u.hash } }))) {
              e.preventDefault();
              return void (s.at && arrive(s));
            }
            if (s.at) session.set("support-agent-place", JSON.stringify({ url: s.url, at: s.at }));
            return;
          }
          // Already on this page: opening it again would only reload everything and throw the visitor to the top.
          e.preventDefault();
          const part = new URL(s.url).hash.length > 1 && document.getElementById(decodeURIComponent(new URL(s.url).hash.slice(1)));
          const way = part ? part.getBoundingClientRect().top : -scrollY;
          if (part) part.scrollIntoView({ block: "start", behavior: glide(way) }); else scrollTo({ top: 0, behavior: glide(way) });
          return;
        }
        e.preventDefault();
        show(place, glide(place.getBoundingClientRect().top - innerHeight / 2));
      };
      return a;
    }
    const chipsFor = (list) => el("div", { className: "chips" }, ...list.map((s) => { const b = el("button", { type: "button" }, s); b.onclick = () => choose(s); return b; }));
    const hello = el("div", { className: "hello" }, el("h3", {}, "How can we help?"), el("p", {}, `Ask about ${config.about}. If the website doesn't say, I'll tell you and point you to a person.`), chipsFor(config.suggestions));
    hello.querySelectorAll(".chips button").forEach((b) => b.append(icon("M5 12h14M13 6l6 6-6 6")));
    const redraw = () => { log.replaceChildren(); if (transcript.length) transcript.forEach(draw); else log.append(hello); again.hidden = !transcript.length; };

    /** The send button: grey without text, and a stop button while an answer is on its way. */
    let shown = "";
    function buttons() {
      const now = busy ? "stop" : input.value.trim() ? "send" : "empty";
      if (now === shown) return;
      if ((now === "stop") !== (shown === "stop")) { sendButton.replaceChildren(icon(busy ? STOP : SEND)); sendButton.setAttribute("aria-label", busy ? "Stop" : "Send"); }
      shown = now;
      if (now === "empty") sendButton.setAttribute("aria-disabled", "true"); else sendButton.removeAttribute("aria-disabled");
    }

    async function ask(text, repeat) {
      text = text.trim();
      if (!text || busy) return;
      const mine = { me: true, text }, request = (busy = new AbortController());
      const slow = setTimeout(() => request.abort("slow"), 45000);
      hint("");
      buttons();
      if (!repeat) { if (!transcript.length) log.replaceChildren(); transcript.push(mine); latest = mine; draw(mine); latest = null; save(); again.hidden = false; }
      const words = el("span", {}, "Reading the website"), wait = el("div", { className: "wait" }, words);
      const later = setTimeout(() => { words.textContent = "Checking the answer"; }, 4500);
      log.append(wait);
      moveTo(log.scrollHeight);
      let reply;
      try {
        const res = await fetch(`${api}/api/chat${query}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: text, visitor, fresh }), signal: request.signal });
        const data = await res.json();
        fresh = false;
        reply = data.error ? { text: data.error, retry: res.status >= 500 ? text : undefined } : data;
        note.textContent = data.remaining <= 5 && data.kind !== "limit" ? `${data.remaining} ${data.remaining === 1 ? "message" : "messages"} left this hour.` : NOTE;
      } catch {
        if (request.signal.reason !== "stopped") reply = { text: "I couldn't connect. Check your connection and try again, or contact us directly:", contact: config.contact, retry: text };
      }
      clearTimeout(slow); clearTimeout(later);
      busy = null;
      if (request.signal.reason === "new chat") return buttons();
      wait.remove();
      if (reply) {
        transcript.push(reply);
        save();
        const node = draw(reply);
        node.classList.add("fresh");
        // Show the start of a long reply, not its end.
        moveTo(Math.max(0, node.offsetTop - log.offsetTop - 70));
      } else {
        // Stopped: the question goes back into the box, ready to be changed.
        transcript = transcript.filter((m) => m !== mine);
        save(); redraw();
        if (!input.value) { input.value = text; typed(); }
      }
      buttons();
    }

    /** The website's own questions that match what is being typed. They are already in the page, so this is instant. */
    const plain = (s) => s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const known = [...new Set([...config.suggestions, ...(config.questions || [])])].map((q) => [q, ` ${plain(q)}`]);
    const SMALL = new Set("a an the is are do does you your i my we can how what when where which who to of in for it and".split(" "));
    let offered = "";
    function hint(value) {
      const words = plain(value).split(" ").filter(Boolean), last = words.at(-1), key = words.filter((w) => !SMALL.has(w) && w.length > 2);
      const found = key.length && words.length < 9 ? known.filter(([q, p]) => plain(q) !== plain(value) && key.every((w) => p.includes(` ${w === last ? w : w.replace(/(ing|ed|es|s|y)$/, "")}`))).slice(0, 3).map(([q]) => q) : [];
      if (found.join("|") === offered) return;
      offered = found.join("|");
      hints.hidden = !found.length;
      hints.replaceChildren(...found.map((q) => { const b = el("button", { type: "button" }, icon("M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM20 20l-4-4"), q); b.onclick = () => { input.value = ""; typed(); choose(q); }; return b; }));
      status.textContent = found.length ? `${found.length} matching ${found.length === 1 ? "question" : "questions"}. Press the up arrow to choose.` : "";
    }

    const isFull = () => panel.classList.contains("full");
    /** Does the chat hide the whole page? */
    const covers = () => small() || isFull();
    /** Remembers which message is being read. The answer puts it back there after a new size made all lines break differently. */
    function holdPlace() {
      const end = log.scrollHeight - log.scrollTop - log.clientHeight < 4;
      const top = log.getBoundingClientRect().top, all = [...log.children].map((n) => [n, n.getBoundingClientRect()]);
      // The first message whose beginning can be seen, or else the long one that fills the window.
      const first = (all.find(([, r]) => r.top >= top && r.top < top + log.clientHeight) || all.find(([, r]) => r.bottom > top) || [])[0];
      const was = first ? first.getBoundingClientRect().top - top : 0;
      return () => {
        if (end) log.scrollTop = log.scrollHeight;
        else if (first) log.scrollTop += first.getBoundingClientRect().top - log.getBoundingClientRect().top - was;
      };
    }
    const steady = (change) => { const back = holdPlace(); change(); back(); };
    const modal = () => { if (covers()) panel.setAttribute("aria-modal", "true"); else panel.removeAttribute("aria-modal"); };
    function setFull(on, seen = true) {
      steady(() => panel.classList.toggle("full", on));
      const name = on ? "Exit full screen" : "Full screen";
      size.replaceChildren(icon(on ? SMALLER : BIGGER));
      size.setAttribute("aria-label", name);
      size.title = name;
      session.set("support-agent-full", on ? "1" : "");
      modal();
      if (seen && !calm()) panel.animate([{ opacity: 0.5 }, { opacity: 1 }], 140);
    }
    size.onclick = () => { setFull(!isFull()); size.focus(); }; // Safari does not focus a clicked button, and then Escape would not reach the chat

    /** The size a visitor chose, on this device. The styles also keep it inside the window when that becomes smaller. */
    const SIZE = "support-agent-size";
    function resize(w, h, back = holdPlace()) {
      const fitIn = (n, least, room) => Math.round(Math.max(Math.min(least, room), Math.min(n, room)));
      host.style.setProperty("--w", `${fitIn(w, 340, innerWidth - 40)}px`);
      host.style.setProperty("--h", `${fitIn(h, 380, innerHeight - 40)}px`);
      back();
    }
    const keepSize = () => local.set(SIZE, JSON.stringify([panel.offsetWidth, panel.offsetHeight]));
    const normalSize = () => { steady(() => { host.style.removeProperty("--w"); host.style.removeProperty("--h"); }); local.set(SIZE, ""); };
    for (const grip of grips) {
      const wide = grip.className !== "grip n", tall = grip.className !== "grip w";
      grip.onpointerdown = (e) => {
        if (e.button) return;
        const { offsetWidth: w, offsetHeight: h } = panel, { clientX: x, clientY: y } = e;
        const back = holdPlace(); // one for the whole drag, so that nothing drifts
        let moved = false;
        grip.setPointerCapture(e.pointerId);
        panel.classList.add("sizing");
        grip.onpointermove = (m) => { moved = true; resize(wide ? w + x - m.clientX : w, tall ? h + y - m.clientY : h, back); };
        grip.onlostpointercapture = () => { grip.onpointermove = null; panel.classList.remove("sizing"); if (moved) keepSize(); };
      };
      grip.onmousedown = (e) => e.preventDefault(); // the text box keeps the cursor
      grip.ondblclick = normalSize;
    }
    corner.onkeydown = (e) => {
      const step = { ArrowLeft: [24, 0], ArrowRight: [-24, 0], ArrowUp: [0, 24], ArrowDown: [0, -24] }[e.key];
      if (!step) return;
      e.preventDefault();
      resize(panel.offsetWidth + step[0], panel.offsetHeight + step[1]);
      keepSize();
    };
    corner.onclick = (e) => { if (!e.detail) normalSize(); }; // Enter or Space, as a double-click does

    function toggle(open, focus = true) {
      panel.classList.toggle("opening", open && focus);
      panel.hidden = !open;
      // Full screen on a phone: tell screen readers that the page behind is out of reach.
      modal();
      opener.hidden = open;
      opener.setAttribute("aria-expanded", String(open));
      session.set("support-agent-open", open ? "1" : "");
      if (open) log.scrollTop = log.scrollHeight;
      if (focus) (open ? input : opener).focus();
    }
    opener.onclick = () => toggle(true);
    close.onclick = () => toggle(false);
    panel.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.stopPropagation(); if (isFull() && !small()) setFull(false); else toggle(false); }
      // On a small screen the chat covers the page, so Tab must not wander to links hidden underneath it.
      if (e.key === "Tab" && covers()) {
        const items = [...panel.querySelectorAll("button,a[href],textarea,[tabindex='0']")].filter((n) => n.getClientRects().length);
        const at = root.activeElement;
        if (e.shiftKey && at === items[0]) { e.preventDefault(); items.at(-1).focus(); }
        else if (!e.shiftKey && at === items.at(-1)) { e.preventDefault(); items[0].focus(); }
      }
    });
    // Typing in the chat must not trigger the site's own keyboard shortcuts.
    for (const type of ["keydown", "keyup", "keypress"]) host.addEventListener(type, (e) => e.stopPropagation());
    // Typing stays light: nothing here measures the page or writes to storage on a key press.
    const sizes = window.CSS.supports("field-sizing", "content");
    let saving;
    const typed = () => {
      const { value } = input, left = config.maxCharacters - value.length;
      if (!sizes) { input.style.height = "auto"; input.style.height = `${input.scrollHeight}px`; }
      tip.textContent = left <= 80 ? `${left} characters left` : "";
      buttons();
      hint(value);
      clearTimeout(saving);
      saving = setTimeout(() => session.set(`support-agent-draft${query}`, value), 400);
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      if (busy || !input.value.trim()) return;
      const text = input.value;
      input.value = "";
      typed();
      ask(text);
    };
    sendButton.onclick = (e) => { if (busy) { e.preventDefault(); busy.abort("stopped"); input.focus(); } };
    box.onclick = (e) => { if (!e.target.closest("button")) input.focus(); };
    again.onclick = () => { if (busy) busy.abort("new chat"); transcript = []; fresh = true; save(); redraw(); input.focus(); };
    input.oninput = typed;
    input.onkeydown = (e) => {
      if (e.isComposing || e.keyCode === 229) return; // still choosing a letter, for example in Hindi or Japanese
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (!busy) form.requestSubmit(); }
      if (e.key === "ArrowUp" && !hints.hidden && !input.value.slice(0, input.selectionStart).includes("\n")) { e.preventDefault(); hints.lastChild.focus(); }
      else if (e.key === "ArrowUp" && !input.value) { const last = transcript.findLast((m) => m.me); if (last) { e.preventDefault(); input.value = last.text; typed(); } }
    };
    hints.onkeydown = (e) => {
      const at = root.activeElement, next = { ArrowUp: at.previousElementSibling || at, ArrowDown: at.nextElementSibling || input }[e.key];
      if (next) { e.preventDefault(); next.focus(); }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); offered = ""; hints.hidden = true; input.focus(); }
    };
    // Keeps the text box above the on-screen keyboard on phones.
    const view = window.visualViewport;
    const fit = () => { host.style.setProperty("--vh", `${view.height}px`); host.style.setProperty("--vt", `${view.offsetTop}px`); };
    if (view) { view.addEventListener("resize", fit); view.addEventListener("scroll", fit); fit(); }

    redraw();
    try { const [w, h] = JSON.parse(local.get(SIZE)); if (w > 0 && h > 0) resize(w, h); } catch {}
    setFull(!!session.get("support-agent-full"), false);
    input.value = session.get(`support-agent-draft${query}`) || "";
    typed();
    if ("open" in script.dataset || (session.get("support-agent-open") && innerWidth > 520)) {
      // Another page of the site opened: the chat stands exactly as the visitor left it. Only the website moves.
      const left = session.get("support-agent-scroll");
      toggle(true, false);
      if (left) log.scrollTop = Number(left);
    }
    addEventListener("pagehide", () => session.set("support-agent-scroll", panel.hidden ? "" : String(Math.round(log.scrollTop))));
  }

  // The settings are kept for the visit, so on the next page the chat stands there at once instead of coming in late.
  // Not on the setup page ("?site="), where a change must show immediately.
  const KEPT = "support-agent-config";
  const load = () => {
    let kept = null;
    try { kept = query ? null : JSON.parse(session.get(KEPT)); } catch {}
    if (kept) mount(kept);
    return fetch(`${api}/api/config${query}`).then((r) => (r.ok ? r.json() : Promise.reject(Object.assign(new Error(`status ${r.status}`), { refused: r.status === 403 }))))
      .then((config) => { if (!query) session.set(KEPT, JSON.stringify(config)); if (!kept) mount(config); })
      .catch((e) => {
        // The website was removed from the agent: the chat goes too. A short loss of connection changes nothing.
        if (kept && e.refused) { session.set(KEPT, ""); document.getElementById("support-agent")?.remove(); }
        throw e;
      }).catch((e) => console.warn(`Support chat could not start (${e.message}). Check that the agent is running and that this website was added on its setup page.`));
  };
  document.body ? load() : addEventListener("DOMContentLoaded", load);
})();
