# Add the support chat to your website

**Go to:** [1. Start](#1-start-the-agent) · [2. Add your website](#2-add-your-website) · [3. AI keys](#3-ai-keys-free) · [4. Go live](#4-go-live) · [Help](#help)

The chat has two parts: the **agent** (a small program that knows the answers) and **one line** on your website.

## 1. Start the agent

You need [Node.js 24 or newer](https://nodejs.org).

```bash
git clone https://github.com/Ajay-jani/customer-support-agent.git support-chat     # or unzip the folder you received
cd support-chat/agent
npm install
npm run setup                         # opens the setup page
```

## 2. Add your website

1. Type your website's address. The chat sets itself up, and you can try it.
2. Copy what the page shows into your website:

| Your website | Where it goes |
|---|---|
| **Next.js** | `app/layout.tsx`, the two lines below. Better: the [ready component](agent/integrations/nextjs/SupportChat.tsx), which keeps the chat on the screen when a link opens another page |
| **WordPress** | Download the plugin from the setup page, upload it, activate |
| **Shopify** | `theme.liquid`, before `</body>` |
| **Webflow, Wix, Squarespace** | Settings > Custom code > Footer |
| **Any other** | The shared page template, before `</body>` |

```tsx
import Script from "next/script";                    // top of app/layout.tsx
<Script src="https://chat.mysite.com/widget.js" />   // just before </body>
```

**The ready component for Next.js:** copy the file into `components/`, put `<SupportChat />` just before `</body>`, and add this line to the **website's** `.env.local` (not the agent's):

```bash
NEXT_PUBLIC_SUPPORT_AGENT_URL=https://chat.mysite.com
```

Visitors can drag the edges of the chat to change its size, open it on the full screen, or minimise it. On a phone it always fills the screen. Nothing to set up.

## 3. AI keys (free)

1. Get a key: [Gemini](https://aistudio.google.com/apikey) (best start), [Groq](https://console.groq.com/keys) or [OpenRouter](https://openrouter.ai/settings/keys). More free platforms, and Claude: [AI-KEYS.md](agent/AI-KEYS.md).
2. In the `agent` folder, copy `.env.example` to `.env` and paste the key after the `=`.
3. Restart the agent: `Ctrl+C`, then `npm start`. On a server: `docker compose up -d`.

To change or remove a key, edit the same line and restart.

Run `npm run keys` to see which keys work. One key is enough. More keys are backups. The setup page shows how much is used. **Keep `.env` private:** never put it on GitHub or in your website.

## 4. Go live

You need a small server with [Docker](https://docs.docker.com/engine/install/), and a web address for the agent, such as `chat.mysite.com`, that points to it.

1. Put the folder on the server, as in step 1. No `npm` is needed there.
2. In `agent/.env`, fill in `DOMAIN`, `SETUP_PASSWORD` (12 or more letters and numbers) and your AI key.
3. In the `agent` folder, run `docker compose up -d`. The `https` lock is set up for you.
4. Open `https://chat.mysite.com/setup` and do step 2 there.

**Update later:** `git pull`, then `docker compose up -d --build`. Your websites and settings are kept.

## Help

| Problem | Do this |
|---|---|
| No chat on the website | Setup page: "Is it on my website?" |
| Old or missing answers | Setup page: "Read my website now" |
| Often "I don't know" | Add an AI key. Add the answer to your website: the setup page lists what visitors asked |
| Setup password lost | Change `SETUP_PASSWORD` in `.env`, then run step 3 of Go live again |
| Remove the chat | Take the line out of your website |

**Content only in a database?** PostgreSQL, MySQL, MongoDB, Supabase and vector databases (Qdrant, Chroma, Weaviate, Pinecone, pgvector) work too: see the [README](README.md#by-hand-for-a-database-or-special-cases).
