# Dellivery NDR Rescue

Live: https://ndr-rescue.ugesh-official13.workers.dev

An agent that contacts customers after a failed delivery, agrees the fix in chat (English, Hindi, Hinglish, Tamil), and writes it back to the TMS.

## Run
Runs on Cloudflare Workers, with data in Supabase (Postgres).

1. Database: run `supabase/schema.sql` once in the Supabase SQL editor.
2. Secrets: add SUPABASE_SECRET_KEY, LLM_API_KEY, TMS_API_KEY and (optionally) OPS_PASSWORD in the Worker settings.
3. Deploy: connect this repo to a Cloudflare Worker named `ndr-rescue`, or run `npm run deploy`.

Locally: copy `.env.example` to `.dev.vars`, fill it in, `npm install`, `npm run dev`.

Test: `npm test`. To score the sample conversations, copy `sample_conversations.jsonl` from the pilot pack into `data/` (not committed, it is the organisers' data), then `npm run eval`.

## How it fits together

    TMS -> (webhook + polling) -> agent.ts -> chat page
                                    |  confirm, then write
                                    v
                                  tms.ts -> TMS
    ops.html <- worker.ts <- store.ts (Supabase)

| File | What it does |
|---|---|
| src/tms.ts | Rate limit, retries, pagination, idempotent writes |
| src/agent.ts | Conversation state machine |
| src/parse.ts | Reads customer messages with rules |
| src/llm.ts | Optional LLM fallback, classifies only, on masked text |
| src/replies.ts | Fixed reply templates in 4 languages |
| src/mask.ts | Hides phone numbers and addresses |
| src/worker.ts | Eval hooks, chat API, ops API, reminders and polling |
| supabase/schema.sql | Tables, the lock and the shared rate limit |

## Brand settings
`config/brands.json` holds a `default` entry and, per brand, only what differs. `tone` is `standard` or `formal`; `languages` lists the reply languages allowed (`en`, `hi`, `hinglish`, `ta`), the first one standing in for any other. For example `"Plum": { "tone": "formal", "languages": ["en", "hi"] }`. The reminder delay is set for all brands by `REMINDER_MINUTES` in `wrangler.jsonc`.

## Known limits
The 300/300 sample score is for rules tuned on those samples, so hidden conversations will score lower. The TMS webhook has not been tested with a real event; polling covers it. The TMS limit of 30 requests a minute caps how many customers can be contacted at once.

See docs/discovery.md for scope, docs/chat-page.md for the chat page and docs/landing-page.md for the landing page (`/`; the ops console is at `/ops`).
