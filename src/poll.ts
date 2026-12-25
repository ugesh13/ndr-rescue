// The timer's backup for the webhook: find new failed deliveries in the TMS and contact them.
import type { TmsClient } from './tms.ts';
import type { Store } from './store.ts';
import type { Agent } from './agent.ts';
import type { Ndr } from './types.ts';
import { log } from './mask.ts';

export interface PollDeps { store: Store; tmsFor: (apiKey: string, newChat?: boolean) => TmsClient; agent: Agent }

// Pages read from the end of the list: enough for 150 new events, and only a few TMS calls.
const MAX_PAGES_BACK = 3;
// After this many failures in one run the TMS or database is probably down, so wait for the next run.
const MAX_FAILURES = 3;

export async function pollNewNdrs({ store, tmsFor, agent }: PollDeps, key: string, limit = 2, maxAgeMs = 60 * 60_000) {
  const tms = tmsFor(key, true);
  // New events are added at the END of the list, so read page 1 for the size, then go backwards.
  const first = await tms.listNdrPage(1);
  const last = Math.max(1, Math.ceil(first.total / first.per_page));
  const fresh: Ndr[] = [];
  for (let page = last; page >= 1 && page > last - MAX_PAGES_BACK; page--) {
    const { data } = page === 1 ? first : await tms.listNdrPage(page);
    const recent = data.filter((n) => Date.now() - Date.parse(n.attempted_at) <= maxAgeMs);
    fresh.push(...recent);
    // An older event on this page means the pages before it are older still. A short last
    // page can be all new, and then the loop carries on.
    if (recent.length < data.length) break;
  }
  fresh.sort((a, b) => Date.parse(a.attempted_at) - Date.parse(b.attempted_at));
  let started = 0, failed = 0;
  for (const ndr of fresh) {
    if (started >= limit || failed >= MAX_FAILURES) break;
    if ((await store.findByAwb(key, ndr.awb))?.ndr.ndr_id === ndr.ndr_id) continue;
    try {
      await agent.start(key, ndr);
      started++;
    } catch (e) {
      // One delivery that cannot be started must not hold up the ones behind it.
      failed++;
      log('poll.start_failed', { awb: ndr.awb, error: String(e) });
    }
  }
  return started;
}
