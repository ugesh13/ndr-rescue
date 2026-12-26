# Architecture

How the NDR rescue agent is built, what it stores, and what we gave up for each choice.
An NDR (non-delivery report) is one failed delivery. The TMS is the courier's own system.

## The whole system

```mermaid
flowchart LR
  customer["Customer<br/>chat page"]
  desk["Ops desk<br/>/ops console"]
  timer["Timer<br/>every minute"]
  subgraph cf["Cloudflare Worker"]
    worker["worker.ts<br/>web routes"]
    poll["poll.ts<br/>finds new NDRs"]
    agent["agent.ts<br/>decides the next step"]
    parse["parse.ts<br/>rules, run first"]
    llm["llm.ts<br/>AI, unclear messages only"]
    replies["replies.ts<br/>fixed replies"]
    tms["tms.ts<br/>limit, retries, safe writes"]
  end
  db[("Supabase<br/>Postgres")]
  courier["Courier TMS<br/>sandbox"]
  gemini["Gemini"]

  customer --> worker
  desk --> worker
  courier -- webhook --> worker
  timer --> worker
  worker --> poll --> agent
  worker --> agent
  agent --> parse
  agent -. "masked text" .-> llm -.-> gemini
  agent --> replies
  agent --> tms --> courier
  agent --> db
```

## What happens to one failed delivery

1. **Found.** The TMS webhook tells us, or the timer finds it in the TMS list every second minute.
2. **First message.** The agent checks that the customer has not opted out, then sends one message about the failure reason.
3. **Reply.** Rules read the message first. The AI model is asked only if the rules cannot read it, and it only picks a label. It never writes to the customer and never calls the TMS.
4. **Confirm.** The agent repeats the choice back: "Deliver on Mon, 28 Dec, morning. Is that correct?"
5. **Write.** Only after a yes does it write to the TMS. STOP is the one exception: it applies at once.
6. **No reply?** One reminder after 30 minutes, then the chat goes to the ops desk.

The state of a chat moves like this:

```mermaid
stateDiagram-v2
  [*] --> open
  open --> confirming: customer chooses
  confirming --> open: customer says no
  confirming --> resolved: yes, saved in the TMS
  resolved --> confirming: customer changes it
  open --> closed: abuse, polite end
  open --> opted_out: STOP
  open --> needs_ops: a person is needed
  confirming --> needs_ops: the write failed
  needs_ops --> open: a person takes over
```

This picture shows the main paths only. For example, STOP works from every state.

## Data model

From `supabase/schema.sql`. There are four tables and no foreign keys between them.

```mermaid
erDiagram
  conversations {
    uuid id PK "random, also the chat link"
    text tenant "hash of the TMS key"
    text awb "parcel number"
    text ndr_id "unique together with tenant"
    jsonb data "the whole chat"
    timestamptz created_at
    timestamptz updated_at
  }
  opt_outs {
    text tenant PK
    text phone_hash PK "hash, not the number"
  }
  locks {
    text key PK
    timestamptz expires_at
  }
  tms_requests {
    text tenant
    timestamptz at
  }
```

| Table | One row is | Why it exists |
| --- | --- | --- |
| `conversations` | One failed delivery we are handling | `data` holds the messages, state, timeline and pending change (see `src/types.ts`). The unique rule on `tenant` + `ndr_id` means the database itself refuses a second chat for one NDR |
| `opt_outs` | One customer who said STOP | Checked before a first message or a reminder |
| `locks` | One job in progress | Two copies of the server never handle the same chat together. A lock ends by itself after 150 seconds |
| `tms_requests` | One TMS request in the last minute | All copies of the server share one count, so together they stay under 30 a minute |

Two small database functions do the parts that must not be interrupted: `try_lock` takes a lock, and `take_tms_slot` counts a request or says how long to wait.

**Who can read it:** row level security is on with no policies, so only the server's secret key can read or write.

**What to know about privacy:** `data` holds the customer's name, phone, address and messages as plain text, and also the TMS key the chat belongs to. Only the opt-out list uses a hash. There is no automatic deletion yet. A real launch would need both fixed.

## How we avoid double-booking

1. Read the shipment first. If the change is already there, do nothing.
2. Send an `Idempotency-Key`. It is the same on every retry, so the TMS can ignore a repeat.
3. If every try fails, read the shipment again before calling it a failure.
4. If it did fail, tell the customer our team will confirm, and put the chat in the ops queue. **Nothing retries it later:** the ops desk books it by hand, or the customer says yes again.

## Trade-offs

| We chose | Because | What it costs |
| --- | --- | --- |
| Rules first, AI only for unclear messages | Cheap, fast, the same every time, and addresses stay with us | A new way of saying something may need the AI or a person |
| Fixed replies, not AI-written ones | The agent cannot promise a refund or a discount | It sounds less natural |
| Confirm before every write | A wrong booking is worse than one more message | One extra step for the customer |
| The whole chat in one `jsonb` column | Simple: read one row, change it, save it | Harder to report on, and the console numbers read every real chat each time |
| Locks and the rate limit in Postgres | No extra service to run | Several database calls per message |
| Webhook and polling together | The TMS team says the webhook drops events | Uses some of the 30 requests a minute |
| 20 of our 28 requests a minute for new chats | Customer replies never wait behind new chats | New chats start more slowly |
| The timer starts at most 2 chats every 2 minutes | Stays inside the TMS limit | About 60 an hour if the webhook is down. A real launch needs a higher limit and a queue |
| The chat link is the only key to a chat | No login for customers | Anyone who has the link can read that chat |
| Test chats borrow an unused delivery if the sandbox cannot create one | The demo opens even when the sandbox is partly down | It uses up sample deliveries |

## Where to look in the code

The README lists every file. Read `src/types.ts` first, then `src/agent.ts`.
