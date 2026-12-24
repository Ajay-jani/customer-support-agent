# Customer support agent

A chat that answers customers from a website's own FAQs, policies and product pages, links to the page it used, and says "I don't know" with a human contact when the site has no answer. It reads the site's database or the site itself, and goes on any website with one script tag.

**Adding the chat to a website? Read [START-HERE.md](START-HERE.md), it takes a few minutes.** This page is the full reference for developers.

- `agent/` is the product.
- The test websites (a made-up lamp shop and a local company site) are not in this repository. `npm test` works without them. `npm run test:browser` and `npm run test:databases` need the lamp shop in `demo-site/`, next to `agent/`.
- `agent/integrations/nextjs/SupportChat.tsx` is a component for Next.js that takes the agent's address from `NEXT_PUBLIC_SUPPORT_AGENT_URL`, for sites with separate test and live versions. It also opens the links in the chat without reloading the page.
- `agent/integrations/wordpress/` is a small plugin that adds the chat to WordPress. The setup page hands it out ready to use.

## Run it

Needs Node.js 24 or later.

```bash
cd agent && npm install && cp .env.example .env && npm run setup            # opens the setup page, http://localhost:4000
```

Add free keys to `agent/.env` to turn AI on: Gemini, Groq, Cloudflare, Z.ai, Requesty and OpenRouter, none of which needs a card. One is enough; each extra one is another backup. `npm run keys` says which ones work. Links and rules: [AI-KEYS.md](agent/AI-KEYS.md). Without any, the agent quotes the site directly.

## Put it on a website

```bash
cd agent && npm run setup      # opens the setup page in your browser
```

1. **Type the website's address.** The agent reads the site and works out the name, colour, contact, products and question buttons. Try the chat right there.
2. **Copy one line** into the website, or for WordPress, download the plugin and activate it.

One agent serves many websites. Each has its own content, limits and history, and a website can only reach its own chat. The free AI allowance belongs to your keys, so all websites share it. A site is read again every 6 hours, or when you press "Read my website now".

The chat only works for visitors once the agent itself is online: see Hosting. Websites added here are kept in `agent/sites/`. To allow another address, such as a staging site, add it to `allowedOrigins` in the site's file and restart.

### By hand, for a database or special cases

Use this when the pages are drawn by JavaScript, when changes must show within minutes, or when the content is only in a database.

1. Copy a file from `agent/examples/` and edit it. `databases.json` shows every kind of source; keep only what you need.
2. Put passwords in `.env` and refer to them as `"env:NAME"`.
3. Run `AGENT_CONFIG=your-file.json npm run check`. It shows what the agent would know and anything it had to skip.
4. Add this to your pages, and list your site in `allowedOrigins`:

```html
<script src="https://your-agent-address/widget.js" defer></script>
```

| Your content is in | Use |
|---|---|
| PostgreSQL, Supabase, Neon | `postgres` |
| MySQL, MariaDB | `mysql` |
| SQLite | `sqlite` |
| MongoDB, also Atlas | `mongodb` |
| Vector databases: Qdrant, Chroma, Weaviate, Pinecone | `vector` |
| pgvector, Supabase Vector | `postgres` |
| Directus, Strapi, or any database behind a REST API | `json` |
| WordPress, WooCommerce | `wordpress` |
| Anything else with public pages, including Shopify and Webflow | `website` |

A vector database looks like this. Only the text stored in each record is read, never the vectors, because those can be searched only with the model that made them:

```json
{ "type": "vector", "engine": "qdrant", "url": "https://my-qdrant:6333", "apiKey": "env:QDRANT_KEY",
  "collections": [{ "collection": "help", "title": "{title}", "body": ["{text}"], "url": "{source}" }] }
```

For Chroma, a record's text is `{document}`. For Pinecone, `url` is the index address and `collection` the namespace.

In a mapping, `{column}` inserts a value, and a line is left out when its column is empty. `{in_stock?In stock:Out of stock}` handles yes/no columns. `{info.about}` reads a value inside a JSON column or nested document, and `{amount/100}` turns cents into a price. Text from block editors (Sanity, Strapi, Contentful, Payload, Slate, Editor.js) is read as plain text. `price` names the numeric column used for "cheapest" and "under 5000". `kind` is the word customers use for your products. If you need a join or a complex filter, create a database view and point `table` at it.

**Use a database user that can only read, and only list public content.** Never connect tables that hold customers, orders or passwords: anything the agent can read, it can repeat to a visitor.

MySQL 8 without TLS refuses password login. Use TLS, or for a database on the same machine add `?allowPublicKeyRetrieval=true` to the connection address.

### Links in the chat, on sites that change pages without reloading

On an ordinary site a link in the chat loads the next page, and the chat opens there again as it was. A site with its own page system (React, Vue, Next.js) can open the link itself, so the chat never leaves the screen. The Next.js component does this. Elsewhere, add one listener with your router's own function:

```js
addEventListener("support-agent:navigate", (e) => { e.preventDefault(); router.push(e.detail.url); });
```

## How an answer is made

1. Tricks, greetings and "talk to a person" are handled by code. So are questions about the site itself ("how does this site work?", "what do you sell?"): code describes the site from its own content. A request for a page ("give me the FAQ link") is looked up by the page's name and address, so a link is never invented, and one of the site's own questions gets the owner's own answer.
2. Price comparisons are calculated by code over every product. If part of the site could not be read, or a condition is not understood (stock, sizes, another currency), it does not calculate.
3. For everything else, code finds the closest passages by words and by meaning, so "cracked shade" also finds "damaged lamp". If there is a key, AI words the answer from them.
4. Code checks the AI's reply: it must quote a passage word for word, every number must be in the sentence it quotes, any web address must be on the page, and it may not drop a "not" or claim something is "best" unless the page does. If it fails, a model from another maker is tried. Two different models must agree when an answer uses words the site never uses, when the visitor gives their own quantity, date or amount, and before the agent says the site has no answer. Sums such as 3 x ₹100 are recalculated by code.
5. If no AI reply passes, the agent quotes the page itself, but only for a strong match. Otherwise it says it doesn't know, and offers a person and the closest questions it can answer. If the free models are all busy, it waits up to 12 seconds, then says it is busy instead of claiming the site has no answer.

The content is copied into memory and refreshed every 15 minutes. Visitors' questions never reach the database, and no AI writes a query.

## Which model does what

| Job | First choice | Why |
|---|---|---|
| Greetings, tricks, price sums, the site's own FAQ questions | No AI | Code is exact and free |
| Finding pages by meaning | Small model on your own server | No key, no limit, nothing leaves the server |
| Everyday questions | Gemini 3.5 Flash-Lite | Accurate, largest free allowance |
| Bad spelling, mixed languages, long stories | Qwen 3.8 on Groq | Did best on these, replies in about half a second |
| Backups | Gemma and GLM on Cloudflare, then OpenRouter, Requesty and Z.ai | [Test results and pictures](agent/AI-PLATFORMS.md) |
| Search words, on large sites only | GPT-OSS 20B on Groq | Easy work, saves the better models |

Behind each first choice stand two to four free backups on separate allowances. The order is in `TASKS` in `src/ai.ts`.

**It cannot use a paid model by accident.** Any model that isn't on a free plan is refused at start-up. This checks the model, not your account: if you switch on billing at a provider, that provider may charge for the same model.

**To use Claude,** fill in `ANTHROPIC_API_KEY`. Haiku then finds search words, Sonnet answers everyday questions and Opus the difficult ones. If the key is empty, wrong or out of credit, the free models do the work.

**To use another paid model,** fill in all three `PAID_AI_` lines in `.env`. It then goes first, with the free models behind it, and stops at 200 calls a day unless you change `PAID_AI_PER_DAY`.

**Search by meaning** downloads its model once from Hugging Face (about 140 MB) and keeps its vectors in the agent's SQLite file, so there is no vector database to run. Set `"vectors": false` to turn it off on a small server: with it the agent uses about 500 MB of memory.

## How the free AI allowance is protected

- **Most messages need one AI call, many need none.** Greetings, tricks, price sums and the site's own FAQ questions are answered by code. A small site is sent whole in one request; a large one sometimes needs a second call to find search words.
- **Checked replies are remembered** for 7 days, so a repeated question is free. When the site's content changes, the memory is ignored at once.
- **Fair shares.** `aiPerDay` (500) is the daily total, no more than a fifth of it in one hour, and `aiPerAddressPerDay` (60) for one visitor's connection.
- **Ceilings per model** in `src/budget.ts` stop just below the free limits seen in December 2026. If a provider still refuses, the agent waits as long as it asks, or until the daily allowance starts again. This survives a restart.
- **A failing model is rested** for 10 seconds, then longer each time, and the next one takes over. One question uses at most three replies, and tries at most six models when some are down.
- **When everything is used up** the agent goes on by quoting the site. Nothing stops working.

`npm run usage` shows today's calls per model, how many replies came from memory, and the questions your website doesn't answer yet.

## Only public content

The chat can only repeat what it has read, so private content is kept out before that:

- **Websites:** admin, login, account, cart and preview pages are skipped, as are pages that ask for a password, pages marked `noindex`, and everything `robots.txt` closes.
- **Databases:** only the tables and columns you name are read. A table such as `users` or `orders`, or a column such as `password`, is refused at start. If visitors may really see it, for example a team page kept in `users`, add `"public": true` to that table.
- **Drafts:** if a table has a column such as `published` or `status` that your `where` does not use, `npm run check` and the log warn you.
- **Keys:** a line holding an API key or a database login is dropped, even when it is on a public page.
- **Questions** about the admin area, passwords or other people's details get a clear refusal and your contact.

These rules go by names. A private table called `list_7` is not recognised, so give the agent a database user that can read only the public tables.

## Privacy

With a free AI key, the visitor's question and the matching public passages go to that provider, which may use them to improve its products. Email addresses and phone or card numbers of 8 digits or more are removed first. Names, street addresses and shorter numbers are not. For full privacy use a local model or no key. Questions are logged with the same details removed, for 30 days, in `.data/agent.db`. Visitor addresses are stored only as keyed hashes.

## Hosting

Run it on any server that keeps a Node process running, or with Docker:

```bash
cd agent && cp .env.example .env      # fill in DOMAIN, SETUP_PASSWORD and an AI key
docker compose up -d
```

This starts the agent and Caddy, which gets and renews the `https` certificate. Everything is kept in Docker volumes. Point the domain to the server first, and keep ports 80 and 443 free.

**Does the server already run Nginx or Apache on those ports?** Start only the agent, and send your web server's `https` traffic for its address to port 4000:

```bash
docker build -t support-agent .
docker run -d --restart unless-stopped -p 127.0.0.1:4000:4000 -v support-agent:/config --env-file .env -e TRUST_PROXY=1 support-agent
```

To use a settings file as well, put it in the volume and set `AGENT_CONFIG=/config/agent.config.json`. With `docker compose`, change it in `docker-compose.yml`.

- **The setup password controls every website on the agent.** Without `SETUP_PASSWORD` the agent makes one and shows it in its start-up log.
- `docker compose` sets `TRUST_PROXY` for you. Behind any other proxy or load balancer, set `TRUST_PROXY=1` (or `"trustProxy": true` in a settings file), or all visitors share one message limit. Do not set it otherwise.
- Use HTTPS in production. Browsers block an `http` chat on an `https` site.
- Point your monitoring at `/health`. It shows failing sources, whether the content is complete, and whether AI is `on`, `resting` or `off`. Reasons are in the server log.
- It is not built for serverless hosting such as Vercel functions, because limits live in a local file. The website itself can be on Vercel.

## Tests

Run these in `agent/`:

| Command | What it proves |
|---|---|
| `npm test` | Checks on AI replies, attacks, limits, messy data, 20,000 documents, and every defect found in review |
| `npm run eval -- examples/lampwright-sqlite.json eval/lampwright.json` | The 20-question test with live AI, paced to stay inside the free limits. Add `--no-ai` to test without a key |
| `npm run test:browser` | Phone, keyboard, size, links, limits and lost connection, in Chrome. Ports 3300, 4100, 4150, 5100 and 5300 must be free |
| `npm run test:setup` | The setup page in Chrome, from an empty agent to a chat on a website. Ports 4100 and 5100 must be free |
| `npm run test:sites` | Three other businesses, each with its own database, structure and kind of website: a clinic (PostgreSQL), a software company (MongoDB) and a restaurant (MySQL). Add `-- --keep` to try them yourself on ports 6101 to 6103. Needs Docker |
| `npm run test:databases` | The same 20 questions on real PostgreSQL, pgvector, MySQL, MariaDB, MongoDB, Qdrant, Chroma, Weaviate, Pinecone (its local version), a REST API and WordPress. Needs Docker |

## Known limits

- Without AI it matches words, so everyday phrasing often gets "I don't know". On questions it had never seen, it got 51 of 80 right on the first try, below the 16-of-20 target. Use at least one AI key for real visitors.
- Without AI, a quoted passage can sometimes be about something close but different. Quotes are labelled as quotes.
- The checks prove the AI quoted a real passage and used real numbers. They cannot prove it understood the passage. For questions in languages other than English, the check on wording is skipped; the others still apply.
- Anything visible on your pages, such as customer reviews, can be quoted. Use `exclude` for sections you don't want read.
- Pages drawn only by JavaScript cannot be crawled. The setup page says so; connect the database instead.
- Automatic setup reads up to 500 pages. Read the filled-in details once before going live: a colour or name can be guessed wrong.
- SQL Server, Oracle and Firebase have no connector of their own. Use a REST API with `json`.
