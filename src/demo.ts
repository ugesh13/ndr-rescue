// Test chats, for when the sandbox cannot create a new failed delivery: use one that is already
// in the TMS and that nobody has a chat about yet.
import { randomInt } from 'node:crypto';
import type { PollDeps } from './poll.ts';
import type { Conversation, Lang, Ndr, Reason } from './types.ts';
import { log } from './mask.ts';

export interface DemoWish { reason?: Reason; lang?: Lang }

const MAX_PAGES = 3;   // of about 42: each page is one TMS request
const MAX_TRIES = 4;   // each try is one more TMS request

// The person testing is not the customer in the TMS, so the chat gets a made-up name and number.
// A number of their own also means one visitor's STOP does not silence later test chats.
export const asDemo = (ndr: Ndr, lang?: Lang): Ndr => ({
  ...ndr,
  customer: {
    name: 'Demo Customer',
    phone: '90000' + String(randomInt(100_000)).padStart(5, '0'),
    preferred_language: lang ?? ndr.customer.preferred_language,
  },
});

function shuffle<T>(list: T[]): T[] {
  for (let i = list.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

// Returns a new chat about an unused open NDR, or undefined if none was found.
export async function startFromOpenList({ store, tmsFor, agent }: PollDeps, key: string, wish: DemoWish): Promise<Conversation | undefined> {
  const tms = tmsFor(key, true);
  // The reason counts more than the language, because the chat can be put in any language.
  const score = (n: Ndr) => (n.reason_code === wish.reason ? 2 : 0) + (n.customer.preferred_language === (wish.lang ?? null) ? 1 : 0);
  const unused: Ndr[] = [];
  const look = (ndrs: Ndr[], used: Set<string>) => unused.push(...ndrs.filter((n) => !used.has(n.awb)));

  // Page 1 also tells how long the list is. The other pages are picked at random, so that the
  // test chats do not run out once the first few pages are used up.
  const first = await tms.listNdrPage(1);
  look(first.data, await store.contacted(key, first.data.map((n) => n.awb)));
  const last = Math.ceil(first.total / first.per_page);
  const others = shuffle(Array.from({ length: Math.max(0, last - 1) }, (_, i) => i + 2)).slice(0, MAX_PAGES - 1);
  for (const page of others) {
    if (unused.some((n) => score(n) === 3)) break;
    const { data } = await tms.listNdrPage(page);
    look(data, await store.contacted(key, data.map((n) => n.awb)));
  }

  // Shuffled first, so two visitors at the same moment rarely want the same one. If they do,
  // startNew gives it to one of them and the other gets the next.
  const best = shuffle(unused).sort((a, b) => score(b) - score(a)).slice(0, MAX_TRIES);
  for (const ndr of best) {
    const chat = await agent.startNew(key, asDemo(ndr, wish.lang));
    if (chat) {
      log('demo.fallback_used', { awb: ndr.awb, wanted: wish.reason, got: ndr.reason_code });
      return chat;
    }
  }
  log('demo.none_left', { unused: unused.length, tried: best.length });
  return undefined;
}
