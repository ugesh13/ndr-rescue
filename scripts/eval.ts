// Runs the 300 sample conversations through the real agent against an in-memory TMS
// and compares what was written with the expected ("gold") outcome.
import { readFileSync } from 'node:fs';
import { Agent } from '../src/agent.ts';
import { MemoryStore } from '../src/store.ts';
import { addDays, isSunday, todayIST, isSlotOver } from '../src/dates.ts';
import type { Action, Ndr } from '../src/types.ts';

const samples = readFileSync(new URL('../data/sample_conversations.jsonl', import.meta.url), 'utf8')
  .trim().split('\n').map((l) => JSON.parse(l));
console.log = () => {};          // silence the agent's event log
const print = (s: string) => process.stdout.write(s + '\n');

let writes: Action[] = [];
const fakeTms = {
  getShipment: async () => ({ opted_out: false }),
  isServiceable: async () => true,
  write: async (_n: string, _a: string, action: Action) => { writes.push(action); return 'written'; },
} as any;
const agent = new Agent(new MemoryStore(), () => fakeTms);

const failures: string[] = [];
let skipped = 0, passed = 0, i = 0;
for (const s of samples) {
  writes = [];
  i++;
  const ndr: Ndr = {
    ndr_id: 'N' + i, awb: 'A' + i, brand: s.brand, reason_code: s.reason_code, attempted_at: new Date().toISOString(),
    payment_mode: 'COD', cod_amount: 499, items: [],
    customer: { name: 'Test', phone: '9' + String(i).padStart(9, '0'), preferred_language: s.language === 'en' ? null : s.language },
    address: { line1: '1, Old Street', city: s.city, pincode: '110001' },
  };
  // A date offset that lands on Sunday, or on a time already over, cannot be booked, so it is not scored.
  if (s.gold.action === 'reattempt') {
    const day = addDays(todayIST(), s.gold.day_offset);
    // A slot that is already over today cannot be booked either.
    if (isSunday(day) || isSlotOver(day, s.gold.slot)) { skipped++; continue; }
  }
  const { conversation } = await agent.start('k', ndr);
  const replies: string[] = [];
  for (const turn of s.customer_turns) replies.push(...(await agent.handle(conversation.id, turn)));

  const w = writes[0];
  const g = s.gold;
  let ok: boolean;
  if (g.action === 'reattempt') ok = w?.type === 'reattempt' && w.date === addDays(todayIST(), g.day_offset) && w.slot === g.slot;
  else if (g.action === 'address_update') ok = w?.type === 'address_update' && w.address.line1 === g.line1 && w.address.pincode === g.pincode && w.address.landmark === g.landmark;
  else if (g.action === 'prepaid' || g.action === 'rto' || g.action === 'opt_out') ok = w?.type === g.action;
  else ok = writes.length === 0;           // no_reply, close_politely, redirect, no_promise
  ok &&= writes.length <= 1;
  if (ok) passed++;
  else failures.push(`${s.conversation_id} ${s.language} gold=${JSON.stringify(g)} got=${JSON.stringify(writes)} turns=${JSON.stringify(s.customer_turns)}`);
}
const scored = samples.length - skipped;
print(`Outcome accuracy: ${passed}/${scored} (${((100 * passed) / scored).toFixed(1)}%), ${skipped} skipped (Sunday or time already over)`);
failures.slice(0, 15).forEach(print);
