// Loads the real chat, exactly as a visitor gets it, for the website named in the address.
const script = document.createElement("script");
script.src = `/widget.js?site=${encodeURIComponent(new URLSearchParams(location.search).get("site") || "")}`;
script.dataset.open = "";
// The chat reads its own <script> tag while loading, which works for added scripts too.
document.body.append(script);
