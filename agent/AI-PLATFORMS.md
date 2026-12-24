# Which AI does what

![A visitor question goes to Gemini for everyday questions and conditions, or to Qwen on Groq for long or misspelled ones. Code checks every reply before the visitor sees it.](docs/who-answers.svg)

![Order of the free models: Gemini, Groq, two on Cloudflare, Gemini again, OpenRouter, Requesty, Z.ai. If none is free the chat quotes the website.](docs/who-takes-over.svg)

## The free team

| Platform | Model | Its job | Calls a day we allow | Our test |
|---|---|---|---|---|
| Google | Gemini 3.5 Flash-Lite | First for everyday questions and conditions | 500 | Accurate, largest allowance |
| Google | Gemini 3.1 Flash-Lite | Backup | 500 | Good, but rejected by our checks more often |
| Groq | Qwen 3.8 27B | First for long, misspelled and mixed-language messages | 90 | Fastest: half a second |
| Groq | GPT-OSS 20B and 120B | Search words on large sites, never answers | 90 each | Both got a cancellation rule wrong |
| Cloudflare | Gemma 4 26B | Backup and second opinion | 110 | 35 of 40 hard questions alone, none wrong |
| Cloudflare | GLM 4.7 Flash | Backup and second opinion | 150 | 32 of 40 hard questions alone, none wrong |
| OpenRouter | Nemotron 3.5 Super | Late backup | 45 | Right, 6 to 8 seconds |
| Requesty | Gemma 4 31B | Late backup | 190 | Right, but about 15 seconds |
| Z.ai | GLM 4.7 Flash | Last | 300 | Key works, but its servers were overloaded |

When a reply is in any doubt, a second model from another maker has to agree. Otherwise the visitor gets "I don't know" and a way to reach a person.

## With a Claude key

Claude then goes first and the free team stays behind it as backup. Not tested yet with a real key.

| Job | Claude model |
|---|---|
| Search words | Haiku 5.5 |
| Everyday questions | Sonnet 5.6 |
| Conditions, comparisons, long or misspelled messages | Opus 5.6 |

Keys and rules: [AI-KEYS.md](AI-KEYS.md). The order is set in `src/ai.ts`, Claude's in `src/claude.ts`. Tested on 24 December 2026.
