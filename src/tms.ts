// TMS client: rate limit, retries with backoff, pagination and safe (idempotent) writes.
import { createHash } from 'node:crypto';
import type { Action, Ndr, Shipment } from './types.ts';
import { log } from './mask.ts';

export class TmsError extends Error {
  status: number; code: string;
  constructor(status: number, code: string, message: string) {
    super(message); this.status = status; this.code = code;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface TmsOptions {
  baseUrl: string; apiKey: string;
  maxPerMinute?: number; maxAttempts?: number; backoffMs?: number; timeoutMs?: number;
  fetchFn?: typeof fetch;
  // Shared rate limiter. Without it, the in-memory one below is used.
  gate?: () => Promise<void>;
}

export class TmsClient {
  private opts: Required<Omit<TmsOptions, 'gate'>> & Pick<TmsOptions, 'gate'>;
  private sent: number[] = [];   // timestamps of requests in the last 60 seconds

  constructor(o: TmsOptions) {
    // 28 not 30: leaves a little room for clock differences with the server.
    this.opts = { maxPerMinute: 28, maxAttempts: 6, backoffMs: 400, timeoutMs: 10_000, fetchFn: (url, init) => fetch(url, init), ...o };
  }

  // Sliding window rate limiter: wait until a slot is free in the last 60 seconds.
  private async waitForSlot(): Promise<void> {
    for (;;) {
      const now = Date.now();
      this.sent = this.sent.filter((t) => now - t < 60_000);
      if (this.sent.length < this.opts.maxPerMinute) { this.sent.push(now); return; }
      await sleep(60_000 - (now - this.sent[0]) + 50);
    }
  }

  private async request<T>(method: string, path: string, body?: unknown, idemKey?: string): Promise<T> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= this.opts.maxAttempts; attempt++) {
      await (this.opts.gate ? this.opts.gate() : this.waitForSlot());
      let wait = this.opts.backoffMs * 2 ** (attempt - 1) * (0.5 + Math.random() / 2);
      try {
        const res = await this.opts.fetchFn(this.opts.baseUrl + path, {
          method,
          headers: {
            authorization: `Bearer ${this.opts.apiKey}`,
            'content-type': 'application/json',
            ...(idemKey ? { 'idempotency-key': idemKey } : {}),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(this.opts.timeoutMs),
        });
        if (res.ok) return (await res.json()) as T;
        const err = ((await res.json().catch(() => ({}))) as { error?: { code?: string; message?: string } }).error;
        const failure = new TmsError(res.status, err?.code ?? 'HTTP_ERROR', err?.message ?? res.statusText);
        // 4xx (except 429) will fail the same way again, so do not retry.
        if (res.status < 500 && res.status !== 429) throw failure;
        if (res.status === 429) wait = Number(res.headers.get('retry-after') ?? '5') * 1000;
        lastError = failure;
      } catch (e) {
        if (e instanceof TmsError) throw e;
        // Network error or timeout: the write may or may not have happened. Named as a TMS
        // problem, so callers can tell it from a problem of our own.
        lastError = new TmsError(0, 'NO_ANSWER', `TMS did not answer: ${String(e)}`);
      }
      log('tms.retry', { method, path, attempt, error: String(lastError) });
      if (attempt < this.opts.maxAttempts) await sleep(wait);
    }
    throw lastError;
  }

  async getNdr(awb: string): Promise<Ndr | undefined> {
    const r = await this.request<{ data: Ndr[] }>('GET', `/v1/ndr?awb=${encodeURIComponent(awb)}`);
    return r.data[0];
  }

  async listNdrPage(page: number, perPage = 50): Promise<{ data: Ndr[]; next_page: number | null; total: number; per_page: number }> {
    return this.request('GET', `/v1/ndr?status=open&page=${page}&per_page=${perPage}`);
  }

  // Walks every page. An async generator lets the caller stop early.
  async *listOpenNdrs(): AsyncGenerator<Ndr> {
    let page: number | null = 1;
    while (page !== null) {
      const r: { data: Ndr[]; next_page: number | null } = await this.listNdrPage(page);
      yield* r.data;
      page = r.next_page;
    }
  }

  getShipment(awb: string): Promise<Shipment> {
    return this.request('GET', `/v1/shipments/${encodeURIComponent(awb)}`);
  }

  async isServiceable(pincode: string): Promise<boolean> {
    const r = await this.request<{ serviceable: boolean }>('GET', `/v1/pincodes/${encodeURIComponent(pincode)}`);
    return r.serviceable;
  }

  registerWebhook(url: string): Promise<unknown> {
    return this.request('POST', '/v1/webhooks', { url });
  }

  // Same shipment + same NDR + same change => same key, so a retry can never double-book.
  // The change is part of the key: the TMS replays the OLD answer if a key is reused.
  // `revision` grows after every successful write, so changing A -> B -> A is not mistaken
  // for a retry of the first A.
  static idempotencyKey(ndrId: string, awb: string, action: Action, revision = 0): string {
    return createHash('sha256').update(JSON.stringify([ndrId, awb, action, revision])).digest('hex').slice(0, 32);
  }

  // True if the TMS already shows this change. Covers "write worked but the reply was lost".
  private static alreadyApplied(s: Shipment, a: Action): boolean {
    switch (a.type) {
      case 'reattempt': return s.next_attempt?.date === a.date && s.next_attempt?.slot === a.slot;
      // Every part must match: a new landmark alone is still a change.
      case 'address_update': return (['line1', 'landmark', 'city', 'pincode'] as const).every((k) => s.address[k] === a.address[k]);
      // The sandbox answers PREPAID_PENDING until the customer pays the link.
      case 'prepaid': return s.payment_mode.toUpperCase().startsWith('PREPAID');
      case 'rto': return s.status.startsWith('RTO');
      case 'opt_out': return s.opted_out;
    }
  }

  async write(ndrId: string, awb: string, action: Action, revision = 0): Promise<'written' | 'already_done'> {
    if (TmsClient.alreadyApplied(await this.getShipment(awb), action)) return 'already_done';
    const key = TmsClient.idempotencyKey(ndrId, awb, action, revision);
    const base = `/v1/shipments/${encodeURIComponent(awb)}`;
    const [path, body] =
      action.type === 'reattempt' ? ['/reattempt', { date: action.date, slot: action.slot, note: 'ndr-rescue bot' }]
      : action.type === 'address_update' ? ['/address', action.address]
      : action.type === 'prepaid' ? ['/payment-mode', { mode: 'prepaid' }]
      : action.type === 'rto' ? ['/rto', { reason: action.reason }]
      : ['/opt-out', {}];
    try {
      await this.request('POST', base + path, body, key);
    } catch (e) {
      // Every retry failed: check once more before calling it a failure.
      if (TmsClient.alreadyApplied(await this.getShipment(awb), action)) return 'written';
      throw e;
    }
    return 'written';
  }
}
