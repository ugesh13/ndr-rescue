# Discovery note: Dellivery NDR rescue pilot

Source: client brief, kick-off call transcript, pilot pack data, TMS sandbox.

## Users
| User | What they need |
|---|---|
| Customer (COD buyer) | Fix a failed delivery quickly, in their own language, without a phone call. Stop messages if they want. |
| NDR desk (40 people, lead: Fatima) | See every conversation, step in when the agent cannot finish. |
| Ops head (Ritu) | Fewer returns, proof of how many were rescued, cost per rescue. |
| Brands | No promises made in their name, no spam. |
| TMS engineer (Karan) | An integration that does not double-book or overload the TMS. |

## Today's process
1. A delivery fails and the TMS raises an NDR.
2. The desk calls from a spreadsheet and reaches about 35% of customers, usually after the courier has marked the shipment for return.
3. The outcome has to get into the TMS. Shipments that are not rescued become returns (RTO), costing the brand Rs 150 to 200 each.

In the pilot data of 2,000 NDRs: 757 customer not reachable (38%), 462 address issue (23%), 270 asked for a later date (14%), 266 refused (13%), 245 cash not ready (12%).

What else the data told us, and what we did:
- 613 customers (31%) have no language on file. Where it is known it always follows the city, so the city picks the language of the first message.
- The courier's remark is more exact than the reason code: 176 pincode mismatches, 151 missing house numbers, 135 missing landmarks, 130 "not ordered". The first message names that problem.
- 1,015 (51%) had already failed twice, so a slow first contact costs the most there.

## Success metrics (4 weeks, pilot brands)
| Metric | Today | Target | How we measure it |
|---|---|---|---|
| RTO rate | 31% | below 24% | RTO shipments / shipped, compared with non-pilot brands |
| Re-attempt success | not given | above 70% | Delivered on re-attempt / re-attempts booked |
| Median time to resolve | not given | under 2 hours | First message to TMS write |
| Time to first contact | not given | under 30 minutes | Failed attempt to first message |
| Cost per rescued shipment | not given | about Rs 10 or less | LLM and channel cost / rescued |

Week 1 we watch: reply rate, share of conversations needing a human, wrong writes (target zero), failed TMS writes, opt-out rate.

## Scope
- Contact by chat (web chat standing in for WhatsApp) for all five failure reasons.
- New slot, corrected address with pincode check and landmark, switch to prepaid, confirmed return.
- Confirm before every change (STOP is applied at once). One reminder, then the ops desk.
- Ops console: list, filters, conversation, takeover, metrics, timeline.
- English, Hinglish, Hindi and Tamil. STOP, abuse and off-topic handling.

## Not in scope
- Voice calls and a real WhatsApp Business number (needs business approval, which does not fit 5 days).
- Discounts, refunds or free delivery, in any form.
- Payment processing: the TMS sends the payment link.
- More than two changes to a saved request. After that a human takes over.

## Decisions and trade-offs
| Decision | Why | Cost of the choice |
|---|---|---|
| Customers may change a booking twice, with a confirmation each time | Plans change; the TMS replaces the old slot instead of adding one | The courier's plan can move twice |
| Rules first, LLM only for unclear messages | Cheap, predictable, addresses stay on our server | New phrasings need the LLM or a human |
| Replies are fixed templates | The agent cannot promise anything it should not | Sounds less natural |
| Confirm, then write | A wrong reschedule is worse than one extra message | One more step for the customer |
| Cloudflare Worker with Supabase | Free, always reachable, nothing to patch | State, locks and the rate limit must live in the database; volume needs a queue |

## Risks
| Risk | Mitigation |
|---|---|
| Double-booking when a write succeeds but the reply is lost | Read the shipment first; same idempotency key on every retry; check again after final failure |
| TMS limit of 30 requests a minute and random 500s | Client-side limiter, backoff, Retry-After. This caps throughput, so real volume needs a higher limit |
| Webhook drops events | Poll as well |
| Misreading a message | Confirm before write; hand to a human after repeated confusion |
| Personal data leaking to an AI provider or logs | Mask before sending; address replies are not sent |
| "I never ordered this" from a relative's order | Confirm once, then RTO, as the desk does today |
