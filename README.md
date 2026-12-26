# Dellivery NDR Rescue

Live app: <https://ndr-rescue.ugesh-official13.workers.dev>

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
| `src/demo.ts` | Test chats on an unused delivery when the sandbox cannot create one |
| `src/config.ts` | Per-brand configuration and language fallback logic |
| `src/dates.ts` | Allowed reattempt dates and slot availability |
| `src/metrics.ts` | Rescue metrics calculations for the ops console |
| `supabase/schema.sql` | Database tables, conversation lock, and shared rate limit |
| `config/brands.json` | Per-brand overrides for signature, actions, tone, and languages |

## Test logins

| Page | Login |
| --- | --- |
| Landing page `/` and the customer chat | None. Press "Start a test chat" |
| Ops console `/ops` | User `ops`. Password: ask me |
| Graders' endpoints `/api/eval/...` | No login. Send your own TMS sandbox key as `tms_api_key` |

## Feature status

Checked on 26 Dec 2026.

> **Sandbox change on 26 Dec:** the pilot pack's README gives one TMS address (`d2fx6o52qv8n2b.cloudfront.net`) and the problem statement gives another (`em6eedf3kv.ap-south-1.awsapprunner.com`). We used the first until 26 Dec. Since then it answers HTTP 500 to every write we send (book, create a test delivery, create a new key), though reading still works. Keys made at one address do not work at the other. We now use the address in the problem statement, where writes work.
>
> If the TMS cannot save a change, the customer sees "I have noted your request, but our system is slow right now. Our team will confirm it." and the chat goes to the ops desk.

### Working

| Feature | How we know |
| --- | --- |
| First message for all five failure reasons, in four languages | Live chats and unit tests |
| New delivery slot, corrected address, switch to prepaid, confirmed return (RTO), STOP | Each was saved in the sandbox by the live site on 26 Dec, then read back from the TMS |
| Asks before every write; no double booking on a retry | Unit tests |
| One reminder, then the ops desk | Seen in the live database |
| Phone numbers and addresses kept away from the AI model | Unit tests |
| Finding new failed deliveries by polling | Seen in the live database |
| Ops console: create a test NDR, take over, send a message, hand back | Tried by hand on the live site on 26 Dec |
| Booking a delivery from a phone | Tried by hand on the live site on 26 Dec |
| Graders' endpoints | Paths and field names match the problem statement; called on the live site |
| Pincode check, and replies in Hindi and Tamil script (bonus) | Live chats and unit tests |

### Partly working

| Feature | What is missing |
| --- | --- |
| Failed writes | Not retried later. The ops desk books by hand |
| TMS webhook | Built, but never seen receiving a real event |
| AI help for unclear messages | Works, but rarely used: 1 of the 43 saved chats |
| Cost per rescue | Counts AI cost only. WhatsApp message prices are not included |
| Contact within 30 minutes | Fine for a small pilot. By polling alone we start about 60 chats an hour |

### Not built

- A real WhatsApp number (the chat page stands in for it) and voice calls (bonus)
- Automatic retry of failed writes
- Automatic deletion of old customer data
- Separate logins for each ops person
- Discounts, refunds and taking payments: left out on purpose, as the brief asks

## AI usage log

AI wrote most of this code. I chose what to build, gave the instructions and approved the changes.

| Where | Tool | What for | Proof |
| --- | --- | --- | --- |
| Writing code, tests and docs | Claude Code: Claude Sonnet 5.6 and Claude Opus 5.6 | Most of the code, tests, bug fixes and documents, including this README | `Co-Authored-By` lines in the Git history |
| Inside the app | Gemini (`gemini-3.5-flash-lite`) | Picks a label for messages the rules cannot read. It does not write replies | `src/llm.ts` |
| Early landing page | Claude Code | A short courier film. Removed the same day; not on the site now | Commits `9c18daf` and `04afa54` |
| Outside the code | Claude, ChatGPT and Gemini chats | Used during the project | None in this repository |

What the AI got wrong and how it was caught: the first version of the "where is my parcel?" fix would have told a customer with a booked day that nothing was booked. Reading the change again caught it before it went live, and a test now covers it.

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

- `ARCHITECTURE.md`: diagrams, data model, and trade-offs
- `docs/discovery.md`: pilot data, scope, metrics, decisions, and risks
- `docs/chat-page.md`: customer chat page details
- `docs/landing-page.md`: landing page details
