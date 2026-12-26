// Storage. The live app uses Supabase (Postgres) through its REST API; tests use memory.
import { createHash } from 'node:crypto';
import type { Conversation } from './types.ts';
import { log } from './mask.ts';

export const phoneHash = (phone: string) => createHash('sha256').update(phone.replace(/\D/g, '').slice(-10)).digest('hex');
// We never store or search by the raw TMS key outside the conversation itself.
export const tenantOf = (apiKey: string) => createHash('sha256').update(apiKey).digest('hex').slice(0, 24);

// The TMS allows 30 requests a minute. We stop at 28, and new chats stop at 20, so that a
// customer's reply does not queue behind a batch of new chats.
const TMS_PER_MINUTE = 28;
const NEW_CHATS_PER_MINUTE = 20;
// The landing page button needs no password, so all visitors together get only a few test chats.
const PUBLIC_DEMOS_PER_MINUTE = 3;

export interface Store {
  save(c: Conversation): Promise<void>;
  get(id: string): Promise<Conversation | undefined>;
  findByAwb(apiKey: string, awb: string): Promise<Conversation | undefined>;
  // Which of these AWBs already have a conversation. One database call for a whole page.
  contacted(apiKey: string, awbs: string[]): Promise<Set<string>>;
  recent(limit?: number): Promise<Conversation[]>;
  waitingForReply(olderThan: string, limit: number): Promise<Conversation[]>;
  // Every real customer chat, for the console numbers. Test-hook runs are left out.
  real(): Promise<Conversation[]>;
  optOut(apiKey: string, phone: string): Promise<void>;
  isOptedOut(apiKey: string, phone: string): Promise<boolean>;
  // Runs fn while nobody else holds the same key.
  lock<T>(key: string, fn: () => Promise<T>): Promise<T>;
}

export class MemoryStore implements Store {
  private rows = new Map<string, string>();
  private optOuts = new Set<string>();
  private locks = new Map<string, Promise<unknown>>();

  private list(): Conversation[] {
    return [...this.rows.values()].map((r) => JSON.parse(r) as Conversation).reverse();
  }
  async save(c: Conversation) { this.rows.set(c.id, JSON.stringify(c)); }
  async get(id: string) { const r = this.rows.get(id); return r ? (JSON.parse(r) as Conversation) : undefined; }
  async findByAwb(apiKey: string, awb: string) { return this.list().find((c) => c.apiKey === apiKey && c.ndr.awb === awb); }
  async contacted(apiKey: string, awbs: string[]) {
    return new Set(this.list().filter((c) => c.apiKey === apiKey && awbs.includes(c.ndr.awb)).map((c) => c.ndr.awb));
  }
  async recent(limit = 200) { return this.list().slice(0, limit); }
  async real() { return this.list().filter((c) => !c.testRun); }
  async waitingForReply(olderThan: string, limit: number) {
    return this.list().filter((c) => (c.state === 'open' || c.state === 'confirming') && !c.takeover && c.lastActivityAt < olderThan).slice(0, limit);
  }
  async optOut(apiKey: string, phone: string) { this.optOuts.add(tenantOf(apiKey) + phoneHash(phone)); }
  async isOptedOut(apiKey: string, phone: string) { return this.optOuts.has(tenantOf(apiKey) + phoneHash(phone)); }
  lock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const result = (this.locks.get(key) ?? Promise.resolve()).then(fn, fn);
    const tail = result.catch(() => {}).finally(() => { if (this.locks.get(key) === tail) this.locks.delete(key); });
    this.locks.set(key, tail);
    return result;
  }
}

export class SupabaseStore implements Store {
  private url: string;
  private key: string;
  constructor(url: string, key: string) { this.url = url; this.key = key; }

  private async call<T>(method: string, path: string, body?: unknown, prefer?: string): Promise<T> {
    const res = await fetch(`${this.url}/rest/v1/${path}`, {
      method,
      headers: {
        apikey: this.key,
        // Old-style keys are JWTs and also go in Authorization; new sb_secret_ keys do not.
        ...(this.key.startsWith('eyJ') ? { authorization: `Bearer ${this.key}` } : {}),
        'content-type': 'application/json',
        ...(prefer ? { prefer } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Database ${res.status}: ${text.slice(0, 200)}`);
    return (text ? JSON.parse(text) : undefined) as T;
  }

  private async select(query: string): Promise<Conversation[]> {
    const rows = await this.call<{ data: Conversation }[]>('GET', `conversations?select=data&${query}`);
    return rows.map((r) => r.data);
  }

  async save(c: Conversation) {
    await this.call('POST', 'conversations?on_conflict=id',
      { id: c.id, tenant: tenantOf(c.apiKey), awb: c.ndr.awb, ndr_id: c.ndr.ndr_id, data: c, updated_at: new Date().toISOString() },
      'resolution=merge-duplicates,return=minimal');
  }
  async get(id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined;
    return (await this.select(`id=eq.${id}`))[0];
  }
  async findByAwb(apiKey: string, awb: string) {
    return (await this.select(`tenant=eq.${tenantOf(apiKey)}&awb=eq.${encodeURIComponent(awb)}&order=created_at.desc&limit=1`))[0];
  }
  async contacted(apiKey: string, awbs: string[]) {
    if (!awbs.length) return new Set<string>();
    const list = awbs.map((a) => encodeURIComponent(`"${a}"`)).join(',');
    const rows = await this.call<{ awb: string }[]>('GET', `conversations?select=awb&tenant=eq.${tenantOf(apiKey)}&awb=in.(${list})`);
    return new Set(rows.map((r) => r.awb));
  }
  recent(limit = 200) { return this.select(`order=updated_at.desc&limit=${limit}`); }
  async real() {
    const all: Conversation[] = [];
    // The database returns at most 1000 rows at a time.
    for (let page = 1000; page === 1000;) {
      const rows = await this.select(`data->>testRun=eq.false&order=id.asc&limit=1000&offset=${all.length}`);
      all.push(...rows);
      page = rows.length;
    }
    return all;
  }
  waitingForReply(olderThan: string, limit: number) {
    return this.select(`data->>state=in.(open,confirming)&data->>takeover=eq.false&updated_at=lt.${olderThan}&order=updated_at.asc&limit=${limit}`);
  }
  async optOut(apiKey: string, phone: string) {
    await this.call('POST', 'opt_outs', { tenant: tenantOf(apiKey), phone_hash: phoneHash(phone) }, 'resolution=ignore-duplicates,return=minimal');
  }
  async isOptedOut(apiKey: string, phone: string) {
    const rows = await this.call<unknown[]>('GET', `opt_outs?select=tenant&tenant=eq.${tenantOf(apiKey)}&phone_hash=eq.${phoneHash(phone)}`);
    return rows.length > 0;
  }

  async lock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    for (let attempt = 0; !(await this.call<boolean>('POST', 'rpc/try_lock', { p_key: key, p_seconds: 150 })); attempt++) {
      if (attempt >= 200) throw new Error('BUSY');
      await new Promise((r) => setTimeout(r, 300));
    }
    try {
      return await fn();
    } finally {
      // The work is already saved, and the lock expires by itself: a failure here must not turn a
      // finished message into "not sent", or hide the real error.
      await this.call('DELETE', `locks?key=eq.${encodeURIComponent(key)}`).catch((e) => log('lock.release_failed', { error: String(e) }));
    }
  }

  // True if one more public test chat may start this minute. It reuses the database's rate
  // counter under its own name, and refuses instead of waiting.
  async publicDemoSlot(): Promise<boolean> {
    return (await this.call<number>('POST', 'rpc/take_tms_slot', { p_tenant: 'public-demo', p_max: PUBLIC_DEMOS_PER_MINUTE })) <= 0;
  }

  // Waits until the shared TMS rate limit has room.
  async tmsSlot(apiKey: string, newChat = false): Promise<void> {
    const max = newChat ? NEW_CHATS_PER_MINUTE : TMS_PER_MINUTE;
    for (;;) {
      const wait = await this.call<number>('POST', 'rpc/take_tms_slot', { p_tenant: tenantOf(apiKey), p_max: max });
      if (wait <= 0) return;
      log('tms.queued', { waitMs: wait, newChat });
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}
