# Discovery note: Dellivery NDR rescue pilot

Source: client brief, kick-off call, pilot data, TMS sandbox.

## Users
| User | What they need |
|---|---|
| Customer (COD buyer) | Fix a failed delivery fast, in their language, without a call. Stop messages if they want. |
| NDR desk (40 people, lead: Fatima) | See every chat, step in when the agent cannot finish. |
| Ops head (Ritu) | Fewer returns, proof of rescues, cost per rescue. |
| Brands | No promises in their name, no spam. |
| TMS engineer (Karan) | No double-booking or overloading the TMS. |

## Today's process
A failed delivery raises an NDR. The desk calls from a spreadsheet and reaches about 35% of customers, usually after the shipment is marked for return. Each return (RTO) costs the brand Rs 150 to 200.

**Pilot data (2,000 NDRs):** not reachable 38%, address issue 23%, later date 14%, refused 13%, cash not ready 12%.
- 31% of customers have no language on file. Elsewhere it follows the city, so the city picks the first message's language.
- The courier's remark is more exact than the reason code (pincode mismatch, missing house number or landmark, "not ordered"), so the first message names that problem.
- 51% had already failed twice, so slow first contact costs most there.

## Success metrics (4 weeks, pilot brands)
| Metric | Today | Target | How we measure it |
|---|---|---|---|
| RTO rate | 31% | below 24% | RTO / shipped, against non-pilot brands |
| Re-attempt success | not given | above 70% | Delivered / re-attempts booked |
| Median time to resolve | not given | under 2 hours | First message to TMS write |
| Time to first contact | not given | under 30 minutes | Failed attempt to first message |
| Cost per rescued shipment | not given | Rs 10 or less | AI and channel cost / rescued |

Week 1 we watch: reply rate, chats needing a human, wrong writes (target zero), failed writes, opt-outs.

## Scope
- Web chat (standing in for WhatsApp) for all five failure reasons.
- New slot, corrected address with pincode check and landmark, switch to prepaid, confirmed return.
- Confirm before every change (STOP applies at once). One reminder, then the ops desk.
- Ops console: list, filters, chat, takeover, metrics, timeline.
- English, Hinglish, Hindi and Tamil; STOP, abuse and off-topic handling.

## Not in scope
- Voice calls and a real WhatsApp number (business approval does not fit 5 days).
- Discounts, refunds or free delivery.
- Payments: the TMS sends the payment link.
- More than two changes to a saved request; then a human takes over.

## Decisions and trade-offs
| Decision | Why | Cost |
|---|---|---|
| Two changes allowed, each confirmed | Plans change; the TMS replaces the old slot | The courier's plan can move twice |
| Rules first, AI only for unclear messages | Cheap, predictable, addresses kept back | New phrasings need the AI or a human |
| Fixed reply templates | No unwanted promises | Sounds less natural |
| Confirm, then write | A wrong reschedule is worse than one extra message | One more step |
| Cloudflare Worker with Supabase | Free, always on, nothing to patch | State, locks and rate limit live in the database; volume needs a queue |

## Risks
| Risk | Mitigation |
|---|---|
| Double-booking if a write's reply is lost | Read the shipment first; same idempotency key on retries; check again after failure |
| 30 requests a minute and random 500s | Limiter, backoff, Retry-After; real volume needs a higher limit |
| Webhook drops events | Poll as well |
| Misreading a message | Confirm before writing; hand to a human after repeated confusion |
| Personal data reaching the AI or logs | Mask first; hold back anything address-like |
| "Never ordered" may be a relative's order | Confirm once, then return, as the desk does |
