# Dellivery NDR Rescue (draft)

An agent that contacts customers after a failed delivery, agrees the fix in chat (English, Hindi, Hinglish, Tamil), and writes it back to the TMS.

## Run
Needs Node 22.18 or newer. No runtime dependencies.

    copy .env.example .env      (then put your TMS key in .env)
    node --env-file=.env src/server.ts

Open http://localhost:3000 for the ops console.

Test: `npm test`. To score the sample conversations, copy `sample_conversations.jsonl` from the pilot pack into `data/` (not committed, it is the organisers' data), then `npm run eval`.

## How it fits together

    TMS -> (webhook + polling) -> agent.ts -> chat page
                                    |  confirm, then write
                                    v
                                  tms.ts -> TMS
    ops.html <- server.ts <- store.ts (SQLite)

| File | What it does |
|---|---|
| src/tms.ts | Rate limit, retries, pagination, idempotent writes |
| src/agent.ts | Conversation state machine |
| src/parse.ts | Reads customer messages with rules |
| src/llm.ts | Optional LLM fallback, classifies only, on masked text |
| src/replies.ts | Fixed reply templates in 4 languages |
| src/mask.ts | Hides phone numbers and addresses |
| src/server.ts | Eval hooks, chat API, ops API |

## Not done yet
One address-change conversation has run against the live sandbox. Not deployed, no LLM key tested. The 300/300 sample score is for rules tuned on those samples, so hidden conversations will score lower.

See docs/discovery.md for scope.
