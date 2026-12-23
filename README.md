# Dellivery NDR Rescue

Live app: https://ndr-rescue.ugesh-official13.workers.dev

An automated Non-Delivery Report (NDR) rescue agent for cash-on-delivery (COD) orders. When a delivery fails, it contacts the customer in chat, resolves the issue in English, Hindi, Hinglish, or Tamil, and writes the confirmed action back to the Transport Management System (TMS).

## What it does

- Handles all five failure reasons from the pilot data: not reachable, address issue, later date, refused, and cash not ready.
- Resolves shipments with a new delivery slot, a corrected address (with pincode check and landmark), a switch to prepaid, or a confirmed return (RTO).
- Asks for confirmation before every TMS write. `STOP` opts the customer out immediately.
- Sends one reminder after the configured delay, then hands unresolved chats to the ops desk.
- Limits saved request changes to two per shipment before a human takes over.
- Provides a landing page at `/`, a customer chat page, and an ops console at `/ops` with conversation filters, manual takeover, metrics, and a timeline.

## Architecture

Runs on Cloudflare Workers (`aws:ap-south-1` placement, next to Supabase in Mumbai) with Postgres storage in Supabase. A cron trigger runs every minute for reminders and TMS polling.

```
TMS -> (webhook + polling) -> src/agent.ts -> public/chat.html
                                 |
                                 | confirm, then write
                                 v
                              src/tms.ts -> TMS

public/ops.html <- src/worker.ts <- src/store.ts (Supabase)
```

| Path | Responsibility |
| --- | --- |
| `src/worker.ts` | HTTP routing, eval hooks, chat API, ops API, cron reminders, and polling |
| `src/agent.ts` | Conversation state machine |
| `src/parse.ts` | Rule-based message parsing and language detection |
| `src/llm.ts` | Optional LLM fallback (classification only, on masked text) |
| `src/replies.ts` | Fixed reply templates in `en`, `hi`, `hinglish`, and `ta` |
| `src/mask.ts` | Masks phone numbers and addresses before logging or calling the LLM |
| `src/tms.ts` | Rate limiting, retries, pagination, and idempotent TMS writes |
| `src/store.ts` | Supabase persistence, locks, and shared rate limit state |
| `src/poll.ts` | Fallback polling when webhooks miss events |
| `src/config.ts` | Per-brand configuration and language fallback logic |
| `src/dates.ts` | Allowed reattempt dates and slot availability |
| `src/metrics.ts` | Rescue metrics calculations for the ops console |
| `supabase/schema.sql` | Database tables, conversation lock, and shared rate limit |
| `config/brands.json` | Per-brand overrides for signature, actions, tone, and languages |

## Setup and deployment

Requires Node.js `>=22.18` and Wrangler v4.

### Production (Cloudflare Workers + Supabase)

1. Run `supabase/schema.sql` once in the Supabase SQL editor.
2. Add these secrets in the Cloudflare Worker settings: `SUPABASE_SECRET_KEY`, `LLM_API_KEY`, `TMS_API_KEY`, and optionally `OPS_PASSWORD`.
3. Non-secret defaults (`SUPABASE_URL`, `TMS_BASE_URL`, `LLM_BASE_URL`, `LLM_MODEL`, `REMINDER_MINUTES`, `EVAL_HOOKS`, and token pricing vars) live in `wrangler.jsonc`.
4. Connect this repository to a Cloudflare Worker named `ndr-rescue`, or deploy manually with:

```bash
npm install
npm run deploy
```

### Local development

Copy `.env.example` to `.dev.vars`, fill in the four secret values, and run:

```bash
npm install
npm run dev
```

## Testing and evaluation

Run unit tests and type checking:

```bash
npm test
npm run typecheck
```

To score sample conversations, place `sample_conversations.jsonl` from the pilot pack in `data/` (ignored by Git as organisers' data), then run:

```bash
npm run eval
```

## Brand settings

`config/brands.json` defines a `default` entry and per-brand overrides. Each brand only needs the fields that differ from `default`:

```json
{
  "default": {
    "signature": "",
    "actions": ["reattempt", "address_update", "prepaid", "rto", "opt_out"],
    "tone": "standard",
    "languages": ["en", "hi", "hinglish", "ta"]
  },
  "boAt": { "signature": "Team boAt" }
}
```

- `tone` accepts `standard` or `formal` and changes the greeting of the first message.
- `languages` restricts reply languages to a subset of `en`, `hi`, `hinglish`, and `ta`. If a customer writes in a language outside the list, the agent replies in the first language listed.
- Reminder timing is global across all brands and controlled by `REMINDER_MINUTES` in `wrangler.jsonc` (default `30`).

## Known limits

- The 300/300 sample score reflects rules tuned on those sample conversations, so unseen conversations will score lower.
- The TMS webhook has not been tested against a live event; minute-level polling covers missed events.
- The TMS limit of 30 requests per minute caps how many customers can be contacted concurrently.
- Voice calls, a real WhatsApp Business number, discounts, refunds, and direct payment collection are out of scope (the TMS sends the payment link).

## Further documentation

- `docs/discovery.md`: pilot data, scope, metrics, decisions, and risks
- `docs/chat-page.md`: customer chat page details
- `docs/landing-page.md`: landing page details
