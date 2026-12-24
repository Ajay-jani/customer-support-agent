# AI keys

The chat works without any key: it then quotes the website. Each key makes it better.

**How it chooses**
1. A working **Claude** key: Claude answers first.
2. No Claude key, a wrong one, no credit left, or its daily limit reached: the **free team** answers. If one model is busy or its reply fails the checks, the next one takes over.
3. Nobody available: it quotes the website, or says so honestly.

Which model does which job: [AI-PLATFORMS.md](AI-PLATFORMS.md)

## Free keys, no card

Copy each key into the `.env` file next to its name. Never into a chat, an email or GitHub.

| Platform | Where | Name in `.env` | Free allowance |
|---|---|---|---|
| Google Gemini | https://aistudio.google.com/apikey | `GEMINI_API_KEY` | about 500 a day for each Flash-Lite model |
| Groq | https://console.groq.com/keys | `GROQ_API_KEY` | 100 a day for each model |
| Cloudflare | https://dash.cloudflare.com/?to=/:account/ai/workers-ai, then "Use REST API" | `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` | 10,000 units a day, about 260 answers |
| Z.ai | https://z.ai/manage-apikey/apikey-list | `ZAI_API_KEY` | free model, often overloaded |
| Requesty | https://app.requesty.ai/sign-up, then create a key | `REQUESTY_API_KEY` | 200 a day |
| OpenRouter | https://openrouter.ai/settings/keys | `OPENROUTER_API_KEY` | 50 a day |

Then run `npm run keys`. It says which keys work and gives each free model one test question. Restart the agent afterwards.

## Claude, paid and optional

Key: https://platform.claude.com/settings/keys, name `ANTHROPIC_API_KEY`. Set a spending limit there too. `CLAUDE_PER_DAY` limits the calls for each Claude model (200 if empty). Claude Max, Ultra and Team plans include monthly API credit: https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers

## Before a real client goes live

- **One account per platform.** Second accounts to get around a limit are against the rules of Groq and OpenRouter, and can get you blocked.
- **Gemini's free plan** may not be used for visitors in the EU, the UK or Switzerland, and Google may read and use the messages.
- **Requesty and OpenRouter:** the companies behind free models may keep or train on messages.
- **Z.ai** does not allow health, finance or investment services.
- **Do not turn on billing** for a Google project or Cloudflare account whose key is used here as a free one: the agent would not notice, and you would pay.

Checked on 24 December 2026. Free plans change without notice.
