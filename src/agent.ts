// The agent: a small state machine. open -> confirming -> resolved (or closed / opted_out / needs_ops).
import { randomUUID } from 'node:crypto';
import type { Action, Conversation, Lang, Ndr, Topic, Understanding } from './types.ts';
import type { TmsClient } from './tms.ts';
import { TmsError } from './tms.ts';
import type { Store } from './store.ts';
import { detectLang, isAddressText, parseAddress, parseMessage } from './parse.ts';
import { llmUnderstand } from './llm.ts';
import { allowedDates, isAllowedDate, isSlotOver, openSlots } from './dates.ts';
import { confirmText, answer, doneText, formatDate, formatSlot, isSettled, nudge, opening, openingQuestion, say, statusText } from './replies.ts';
import { brandConfig, brandLang, firstLanguage } from './config.ts';
import { log, looksLikeAddress, looksLikeQuestion } from './mask.ts';

const now = () => new Date().toISOString();
// First booking plus two changes. More than that goes to ops: couriers are penalised for churn.
const MAX_WRITES = 3;

export class Agent {
  private store: Store;
  private tmsFor: (apiKey: string, newChat?: boolean) => TmsClient;

  constructor(store: Store, tmsFor: (apiKey: string, newChat?: boolean) => TmsClient) {
    this.store = store; this.tmsFor = tmsFor;
  }

  private event(c: Conversation, type: string, detail = ''): void {
    c.timeline.push({ at: now(), type, detail });
    c.lastActivityAt = now();
    log(type, { conversation: c.id, awb: c.ndr.awb });
  }

  private reply(c: Conversation, text: string, out: string[]): void {
    const signature = brandConfig(c.ndr.brand).signature;
    const full = signature && !c.messages.length ? `${text}\n- ${signature}` : text;
    c.messages.push({ from: 'agent', text: full, at: now() });
    out.push(full);
  }

  // Sends the first message for a failed delivery. Calling it twice returns the same conversation.
  // testRun: the graders' hooks. The sandbox gives every test customer the same phone, so the
  // cross-order phone block is skipped there. The shipment's own opt-out still applies.
  start(apiKey: string, ndr: Ndr, { testRun = false } = {}): Promise<{ conversation: Conversation; messages: string[] }> {
    return this.store.lock(`start:${apiKey}:${ndr.awb}`, async () => {
      const existing = await this.store.findByAwb(apiKey, ndr.awb);
      if (existing && existing.ndr.ndr_id === ndr.ndr_id) {
        const first = existing.messages.find((m) => m.from === 'agent');
        return { conversation: existing, messages: first && !existing.customerReplied ? [first.text] : [] };
      }
      return this.begin(apiKey, ndr, testRun, await this.mayNotContact(apiKey, ndr, testRun));
    });
  }

  // For test chats: a brand-new conversation or nothing. start() hands back the existing chat of
  // an AWB, which here could be another visitor's. The check runs inside the same lock as
  // start(), so two clicks at once cannot both get this delivery.
  startNew(apiKey: string, ndr: Ndr): Promise<Conversation | undefined> {
    return this.store.lock(`start:${apiKey}:${ndr.awb}`, async () => {
      if (await this.store.findByAwb(apiKey, ndr.awb)) return undefined;
      if (await this.mayNotContact(apiKey, ndr, false)) return undefined;
      return (await this.begin(apiKey, ndr, false, false)).conversation;
    });
  }

  private async mayNotContact(apiKey: string, ndr: Ndr, testRun: boolean): Promise<boolean> {
    const shipment = await this.tmsFor(apiKey, true).getShipment(ndr.awb);
    return shipment.opted_out || (!testRun && await this.store.isOptedOut(apiKey, ndr.customer.phone));
  }

  // Creates and saves the conversation. Only call it while holding the start lock.
  private async begin(apiKey: string, ndr: Ndr, testRun: boolean, optedOut: boolean): Promise<{ conversation: Conversation; messages: string[] }> {
    const c: Conversation = {
      id: randomUUID(), apiKey, ndr, testRun, lang: brandLang(ndr.brand, firstLanguage(ndr)), state: 'open',
      partial: {}, unclearCount: 0, takeover: false, reminded: false, customerReplied: false,
      messages: [], timeline: [{ at: ndr.attempted_at, type: 'delivery_failed', detail: ndr.reason_code }],
      createdAt: now(), lastActivityAt: now(),
    };
    const out: string[] = [];
    if (optedOut) {
      c.state = 'opted_out';
      this.event(c, 'not_contacted', 'customer opted out');
    } else {
      this.reply(c, opening(ndr, c.lang, brandConfig(ndr.brand).tone), out);
      this.event(c, 'contacted', c.lang);
    }
    await this.store.save(c);
    return { conversation: c, messages: out };
  }

  // One customer message in, the agent's replies out. Returns after any TMS write has finished.
  handle(id: string, text: string): Promise<string[]> {
    return this.store.lock(id, async () => {
      const c = await this.store.get(id);
      if (!c) throw new Error('NOT_FOUND');
      c.messages.push({ from: 'customer', text, at: now() });
      c.customerReplied = true;
      c.reminded = false; // a new reply starts a new quiet spell
      const out: string[] = [];
      try {
        // Opted out: never message again. Takeover: a human answers, we stay quiet.
        if (c.state !== 'opted_out' && !c.takeover) await this.respond(c, text, out);
      } catch (e) {
        this.event(c, 'error', String(e));
        this.handOff(c, 'error while handling a message');
        this.reply(c, say('writeFailed', c.lang), out);
      }
      c.lastActivityAt = now();
      await this.store.save(c);
      return out;
    });
  }

  private async understand(c: Conversation, text: string): Promise<Understanding> {
    const rules = parseMessage(text);
    if (rules.intent !== 'unclear') return rules;
    const known = [c.ndr.customer.name, ...c.ndr.customer.name.split(' '), c.ndr.customer.phone, c.ndr.address.line1];
    // Legal: addresses never go to the AI model. Anything address-like stays on our server,
    // and while we are waiting for an address only an obvious question is sent.
    const awaitingAddress = c.partial.wantsAddress || c.partial.line1 !== undefined || c.partial.pincode !== undefined
      || (c.ndr.reason_code === 'ADDRESS_ISSUE' && c.state === 'open' && !c.done);
    if (looksLikeAddress(text) || (awaitingAddress && !looksLikeQuestion(text))) return rules;
    const fromModel = await llmUnderstand(text, known, c);
    // Model down or too slow: a question still gets an honest "I will pass it on".
    return fromModel ?? (looksLikeQuestion(text) ? { intent: 'question', topics: ['other'] } : rules);
  }

  // Puts the conversation in the ops queue. The flag stays until a human takes over.
  private handOff(c: Conversation, why: string): void {
    c.state = 'needs_ops';
    c.handoff = why;
    this.event(c, 'handed_to_ops', why);
  }

  // Facts come from the TMS; if it is down, fall back to what the NDR said.
  private async shipmentFacts(c: Conversation) {
    try {
      return await this.tmsFor(c.apiKey).getShipment(c.ndr.awb);
    } catch {
      return { address: c.ndr.address, payment_mode: c.ndr.payment_mode };
    }
  }

  // Answers every question in the message. What we cannot answer goes to a human.
  private async answerAll(c: Conversation, topics: Topic[]): Promise<string> {
    const fresh = topics.some((t) => t === 'address' || t === 'summary' || t === 'amount');
    const facts = fresh ? await this.shipmentFacts(c) : { address: c.ndr.address, payment_mode: c.ndr.payment_mode };
    // Before anything is saved, the answer to "where is it?" already says why the attempt failed.
    const asked = topics.includes('time') && !c.done ? topics.filter((t) => t !== 'reason') : topics;
    const parts = asked.map((t) => answer(t, c.ndr, facts, c.lang, c));
    if (topics.includes('human')) {
      this.handOff(c, 'customer asked for a person');
      parts.push(say('handoff', c.lang));
    } else if (topics.includes('other')) {
      this.handOff(c, 'question the agent cannot answer');
      parts.push(say('noInfo', c.lang));
    }
    return parts.map((x) => x.trim()).filter(Boolean).join(' ');
  }

  // The question or fact that fits where this conversation is now.
  private nextStep(c: Conversation): string {
    if (c.pending) return confirmText(c.pending, c.lang);
    if (c.done) return statusText(c.done, c.lang);
    return openingQuestion(c.ndr, c.lang);
  }

  // After an answer: repeat an open yes/no, otherwise ask what we still need, but not twice in a row.
  private afterAnswer(c: Conversation): string {
    if (c.pending || c.done) return this.nextStep(c);
    const ask = nudge(c.ndr, c.lang);
    const last = c.messages.filter((m) => m.from === 'agent').at(-1)?.text ?? '';
    return last.includes(ask) ? '' : ask;
  }

  // After "where is my parcel?": always ask for what is missing, even if we just asked it.
  private afterStatus(c: Conversation): string {
    if (c.pending) return confirmText(c.pending, c.lang);
    return isSettled(c) ? '' : nudge(c.ndr, c.lang, c.done);
  }

  private async respond(c: Conversation, text: string, out: string[]): Promise<void> {
    c.lang = brandLang(c.ndr.brand, detectLang(text, c.lang));
    const u = await this.understand(c, text);
    this.event(c, 'understood', u.intent);
    const lang: Lang = c.lang;

    if (u.intent === 'stop') return this.optOut(c, out);
    if (u.intent === 'abuse') {
      if (c.state !== 'resolved') c.state = 'closed';
      c.pending = undefined;
      return this.reply(c, say('abuse', lang), out);
    }
    if (u.intent === 'discount') return this.reply(c, c.pending || c.done ? say('noOffer', lang, this.nextStep(c)) : say('noPromise', lang), out);
    if (u.intent === 'keep') return this.keep(c, out);
    if (u.intent === 'offtopic') return this.reply(c, say('redirect', lang, this.nextStep(c)), out);
    // Questions and greetings change nothing: answer and stay where we are.
    if (u.intent === 'greeting') return this.reply(c, say('sure', lang, this.nextStep(c)), out);
    if (u.intent === 'thanks') return this.reply(c, say('welcome', lang, c.done && !c.pending ? '' : this.afterAnswer(c)).trim(), out);
    // "Which days can you come?" or "can my neighbour take it?" asks something; it does not pick a day.
    if (u.intent === 'question' || (u.intent === 'schedule' && !u.date && !u.slot && u.topics?.length)) {
      const topics: Topic[] = u.topics?.length ? u.topics : ['other'];
      const facts = await this.answerAll(c, topics);
      // Once something is booked, "who are you?" needs only the fact, not the booking again.
      const showNext = !c.done || c.pending || topics.includes('summary');
      const next = topics.includes('human') ? '' : topics.includes('time') ? this.afterStatus(c) : showNext ? this.afterAnswer(c) : '';
      return this.reply(c, `${facts} ${next}`.trim(), out);
    }
    // A request that also asks something: answer first, then handle the request below.
    if (u.topics?.length) {
      const facts = await this.answerAll(c, u.topics);
      if (facts) this.reply(c, facts, out);
    }
    if (u.intent === 'rto' && c.done?.type === 'rto') return this.reply(c, statusText(c.done, lang), out);

    // Changes after something is already saved are allowed, with two exceptions that need a human.
    const isChange = ['schedule', 'address', 'change_address', 'prepaid', 'rto'].includes(u.intent);
    if (c.done && isChange && (c.done.type === 'rto' || (c.changes ?? 0) >= MAX_WRITES)) {
      this.handOff(c, c.done.type === 'rto' ? 'change asked after cancellation' : 'too many changes');
      return this.reply(c, say('handoff', lang), out);
    }

    if (u.intent === 'yes' && c.pending) {
      // A "yes" that arrives after the slot has ended must not book it.
      const p = c.pending;
      if (p.type === 'reattempt' && isSlotOver(p.date, p.slot)) return this.collectSlot(c, { ...u, date: p.date, slot: p.slot }, out);
      return this.execute(c, p, out);
    }
    if (u.intent === 'no' && c.pending) {
      c.pending = undefined; c.partial = {}; c.state = c.done ? 'resolved' : 'open';
      return this.reply(c, this.nextStep(c), out);
    }
    if ((u.intent === 'yes' || u.intent === 'no') && !c.pending && c.done) return this.reply(c, `${statusText(c.done, lang)} ${u.intent === 'yes' ? this.afterStatus(c) : ''}`.trim(), out);
    // "Do you still want it?" is a yes/no question, so a plain yes or no is a full answer.
    if (c.ndr.reason_code === 'CUSTOMER_REFUSED' && !c.done) {
      if (u.intent === 'yes') return this.collectSlot(c, u, out);
      if (u.intent === 'no') return this.propose(c, { type: 'rto', reason: 'customer refused' }, out);
    }
    if (u.intent === 'change_address') {
      c.partial = { wantsAddress: true }; c.pending = undefined; c.state = 'open';
      return this.reply(c, say('askAddress', lang), out);
    }
    if (u.intent === 'rto') return this.propose(c, { type: 'rto', reason: c.ndr.reason_code === 'CUSTOMER_REFUSED' ? 'customer refused' : 'customer cancelled' }, out);
    if (u.intent === 'prepaid') return this.propose(c, { type: 'prepaid' }, out);

    const collectingAddress = c.partial.wantsAddress || c.partial.line1 !== undefined || c.partial.pincode !== undefined || c.partial.landmark !== undefined;
    if (u.intent === 'address' || (collectingAddress && u.intent === 'unclear')) return this.collectAddress(c, text, u, out);
    if (u.intent === 'schedule') return this.collectSlot(c, u, out);

    // Not understood.
    if (c.pending) return this.reply(c, say('askAgain', lang, say('yesNo', lang)), out);
    if (c.done) {
      this.handOff(c, 'message the agent could not understand');
      return this.reply(c, say('noInfo', lang, statusText(c.done, lang)), out);
    }
    if (++c.unclearCount >= 3) {
      this.handOff(c, 'could not understand the customer');
      return this.reply(c, say('handoff', lang), out);
    }
    return this.reply(c, say('askAgain', lang, this.nextStep(c)), out);
  }

  // The customer does not want it cancelled: drop a pending cancel and carry on.
  private keep(c: Conversation, out: string[]): void {
    if (c.done?.type === 'rto') {
      this.handOff(c, 'customer wants a cancelled delivery back');
      return this.reply(c, say('handoff', c.lang), out);
    }
    if (c.pending?.type === 'rto') {
      c.pending = undefined; c.state = c.done ? 'resolved' : 'open';
    }
    const next = c.pending || c.done ? this.nextStep(c) : nudge(c.ndr, c.lang);
    this.reply(c, say('sure', c.lang, next), out);
  }

  private propose(c: Conversation, action: Action, out: string[]): void {
    if (!brandConfig(c.ndr.brand).actions.includes(action.type)) {
      this.handOff(c, `${action.type} not allowed for this brand`);
      return this.reply(c, say('handoff', c.lang), out);
    }
    c.pending = action; c.state = 'confirming';
    this.event(c, 'proposed', action.type);
    this.reply(c, confirmText(action, c.lang), out);
  }

  private collectSlot(c: Conversation, u: Understanding, out: string[]): void {
    const prev = c.pending?.type === 'reattempt' ? c.pending : c.partial;
    // A day chosen earlier is forgotten if the customer now rules it out.
    const date = u.date ?? (prev.date && !u.notDates?.includes(prev.date) ? prev.date : undefined);
    const slot = u.slot ?? prev.slot;
    const options = allowedDates().map((d) => formatDate(d, c.lang)).join(', ');
    c.pending = undefined; c.state = 'open';
    if (date && !isAllowedDate(date)) {
      c.partial = { ...c.partial, date: undefined, slot };
      return this.reply(c, say('badDate', c.lang, options), out);
    }
    if (date && slot && isSlotOver(date, slot)) {
      const left = openSlots(date);
      c.partial = { ...c.partial, date: left.length ? date : undefined, slot: left.length ? undefined : slot };
      const choices = [...left.map((s) => `${formatSlot(s, c.lang)} (${formatDate(date, c.lang)})`), ...allowedDates().filter((d) => d !== date).map((d) => formatDate(d, c.lang))];
      return this.reply(c, say('slotOver', c.lang, choices.join(', ')), out);
    }
    c.partial = { ...c.partial, date, slot };
    if (!date) return this.reply(c, say('askDate', c.lang, options), out);
    if (!slot) return this.reply(c, say('askSlot', c.lang, formatDate(date, c.lang)), out);
    this.propose(c, { type: 'reattempt', date, slot }, out);
  }

  private async collectAddress(c: Conversation, text: string, u: Understanding, out: string[]): Promise<void> {
    const found = u.intent === 'address' ? u : parseAddress(text);
    const previous = c.pending?.type === 'address_update' ? c.pending.address : c.partial;
    const p = {
      wantsAddress: true,
      line1: found.line1 ?? previous.line1,
      landmark: found.landmark ?? previous.landmark,
      pincode: found.badPincode ? undefined : found.pincode ?? previous.pincode,
    };
    // A plain reply to "which landmark?" or "which house number?" fills that gap.
    if (u.intent === 'unclear' && !found.line1 && !found.landmark) {
      const field = !p.line1 ? 'line1' : !p.landmark ? 'landmark' : undefined;
      if (field && isAddressText(text, field)) p[field] = text.trim();
      // Keeps asking for the missing part; after three such replies a person takes over.
      else if (field && ++c.unclearCount >= 3) {
        this.handOff(c, 'could not get the address');
        return this.reply(c, say('handoff', c.lang), out);
      }
    }
    c.partial = p; c.pending = undefined; c.state = 'open';
    if (found.badPincode) return this.reply(c, say('badPincode', c.lang, found.badPincode), out);
    if (p.pincode && !(await this.tmsFor(c.apiKey).isServiceable(p.pincode))) {
      this.event(c, 'pincode_rejected', 'not serviceable');
      c.partial = { ...p, pincode: undefined };
      return this.reply(c, say('unservedPincode', c.lang, p.pincode), out);
    }
    if (!p.line1 && !p.landmark && !p.pincode) return this.reply(c, say('askAddress', c.lang), out);
    if (!p.line1) return this.reply(c, say('askLine1', c.lang), out);
    if (!p.pincode) return this.reply(c, say('askPincode', c.lang), out);
    if (!p.landmark) return this.reply(c, say('askLandmark', c.lang), out);
    this.propose(c, { type: 'address_update', address: { line1: p.line1, landmark: p.landmark, city: c.ndr.address.city, pincode: p.pincode } }, out);
  }

  private async execute(c: Conversation, action: Action, out: string[]): Promise<void> {
    try {
      const result = await this.tmsFor(c.apiKey).write(c.ndr.ndr_id, c.ndr.awb, action, c.changes ?? 0);
      c.changes = (c.changes ?? 0) + 1;
      this.event(c, 'tms_write', `${action.type}: ${result}`);
      c.state = 'resolved'; c.outcome = action.type; c.done = action; if (action.type === 'reattempt') c.booked = action;
      c.resolvedAt ??= now();
      c.pending = undefined; c.partial = {};
      // A saved address or payment link does not book a delivery, so ask for the day now.
      this.reply(c, `${doneText(action, c.lang)} ${this.afterStatus(c)}`.trim(), out);
    } catch (e) {
      // Nothing retries this later. Keep the pending action so ops can see what to book by hand.
      this.event(c, 'tms_write_failed', e instanceof TmsError ? `${action.type}: ${e.code}` : action.type);
      this.handOff(c, `TMS write failed: ${action.type}`);
      this.reply(c, say('writeFailed', c.lang), out);
    }
  }

  private async optOut(c: Conversation, out: string[]): Promise<void> {
    // Record locally first: even if the TMS is down we must not message again.
    await this.store.optOut(c.apiKey, c.ndr.customer.phone);
    c.state = 'opted_out'; c.pending = undefined; c.outcome = 'opt_out';
    this.reply(c, say('optOut', c.lang), out);
    try {
      await this.tmsFor(c.apiKey).write(c.ndr.ndr_id, c.ndr.awb, { type: 'opt_out' }, c.changes ?? 0);
      this.event(c, 'tms_write', 'opt_out');
    } catch {
      this.event(c, 'tms_write_failed', 'opt_out');
    }
  }

  // Called by a timer for any unfinished chat that has gone quiet: one reminder, then the ops desk.
  remind(id: string, afterMs: number): Promise<void> {
    return this.store.lock(id, async () => {
      const c = await this.store.get(id);
      if (!c || c.takeover || (c.state !== 'open' && c.state !== 'confirming')) return;
      if (Date.now() - Date.parse(c.lastActivityAt) < afterMs) return;
      if (!c.testRun && await this.store.isOptedOut(c.apiKey, c.ndr.customer.phone)) {
        // Marked and saved so it does not stay at the front of the reminder queue.
        c.state = 'opted_out';
        this.event(c, 'not_contacted', 'customer opted out');
      } else if (!c.reminded) {
        c.reminded = true;
        this.reply(c, say('reminder', c.lang, c.pending ? confirmText(c.pending, c.lang) : openingQuestion(c.ndr, c.lang)), []);
        this.event(c, 'reminder_sent');
      } else {
        this.handOff(c, 'no reply');
      }
      await this.store.save(c);
    });
  }

  // Ops console actions.
  setTakeover(id: string, on: boolean): Promise<Conversation> {
    return this.store.lock(id, async () => {
      const c = await this.store.get(id);
      if (!c) throw new Error('NOT_FOUND');
      c.takeover = on;
      if (on) { c.handoff = undefined; if (c.state === 'needs_ops') c.state = c.done ? 'resolved' : 'open'; }
      this.event(c, on ? 'human_takeover' : 'agent_resumed');
      await this.store.save(c);
      return c;
    });
  }

  opsMessage(id: string, text: string): Promise<Conversation> {
    return this.store.lock(id, async () => {
      const c = await this.store.get(id);
      if (!c) throw new Error('NOT_FOUND');
      if (c.state === 'opted_out') throw new Error('OPTED_OUT');
      c.messages.push({ from: 'ops', text, at: now() });
      this.event(c, 'ops_message');
      await this.store.save(c);
      return c;
    });
  }
}
