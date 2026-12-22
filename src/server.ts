// HTTP server: eval hooks, customer chat API, ops API, webhook, static pages and background jobs.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { TmsClient, TmsError } from './tms.ts';
import { Store } from './store.ts';
import { Agent } from './agent.ts';
import { metrics } from './metrics.ts';
import { log, maskPhone } from './mask.ts';
import type { Conversation } from './types.ts';

const env = process.env;
const BASE = env.TMS_BASE_URL ?? 'https://d2fx6o52qv8n2b.cloudfront.net';
const KEY = env.TMS_API_KEY ?? '';
const DB = env.DB_PATH ?? 'data/app.db';
const REMIND_MS = Number(env.REMINDER_MINUTES ?? 30) * 60_000;

if (DB !== ':memory:') mkdirSync(dirname(DB), { recursive: true });
const store = new Store(DB);
// One client per API key, so each key gets its own rate limit.
const clients = new Map<string, TmsClient>();
const tmsFor = (apiKey: string) => {
  let c = clients.get(apiKey);
  if (!c) clients.set(apiKey, (c = new TmsClient({ baseUrl: BASE, apiKey })));
  return c;
};
const agent = new Agent(store, tmsFor);

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

async function body(req: IncomingMessage): Promise<Record<string, any>> {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 20_000) throw new HttpError(413, 'Body too large');
  }
  try { return raw ? JSON.parse(raw) : {}; } catch { throw new HttpError(400, 'Invalid JSON'); }
}

const str = (v: unknown, name: string): string => {
  if (typeof v !== 'string' || !v.trim()) throw new HttpError(400, `${name} is required`);
  return v.trim();
};

const send = (res: ServerResponse, status: number, data: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
};

// What the browser is allowed to see: no API key, phone masked.
const view = (c: Conversation) => {
  const { apiKey, ndr, ...rest } = c;
  return { ...rest, ndr: { ...ndr, customer: { ...ndr.customer, phone: maskPhone(ndr.customer.phone) } } };
};
const texts = (messages: string[]) => ({ messages: messages.map((text) => ({ text })) });

function checkOps(req: IncomingMessage): void {
  if (!env.OPS_PASSWORD) return;
  const given = Buffer.from(req.headers.authorization ?? '');
  const want = Buffer.from('Basic ' + Buffer.from('ops:' + env.OPS_PASSWORD).toString('base64'));
  if (given.length !== want.length || !timingSafeEqual(given, want)) throw new HttpError(401, 'Login required');
}

async function startByAwb(apiKey: string, awb: string) {
  const ndr = await tmsFor(apiKey).getNdr(awb);
  if (!ndr) throw new HttpError(404, 'No NDR for that AWB');
  return agent.start(apiKey, ndr);
}

// Contacts up to `limit` open NDRs that have no conversation yet.
async function pull(limit: number, maxAgeMs = Infinity): Promise<number> {
  let started = 0, seen = 0;
  for await (const ndr of tmsFor(KEY).listOpenNdrs()) {
    if (started >= limit || ++seen > 2500) break;
    if (Date.now() - Date.parse(ndr.attempted_at) > maxAgeMs) continue;
    if (store.findByAwb(KEY, ndr.awb)?.ndr.ndr_id === ndr.ndr_id) continue;
    await agent.start(KEY, ndr);
    started++;
  }
  return started;
}

const PAGES: Record<string, string> = { '/': 'ops.html', '/ops': 'ops.html', '/chat': 'chat.html' };

async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://x');
  const path = url.pathname;
  const post = req.method === 'POST';
  let m: RegExpMatchArray | null;

  if (path === '/health') return send(res, 200, { ok: true });

  // Test hooks used by the graders. Off unless EVAL_HOOKS=1.
  if (path.startsWith('/api/eval/')) {
    if (env.EVAL_HOOKS !== '1') throw new HttpError(404, 'Not found');
    if (post && path === '/api/eval/conversations') {
      const b = await body(req);
      const r = await startByAwb(str(b.tms_api_key, 'tms_api_key'), str(b.awb, 'awb'));
      return send(res, 200, { conversation_id: r.conversation.id, ...texts(r.messages) });
    }
    if (post && (m = path.match(/^\/api\/eval\/conversations\/([\w-]+)\/messages$/))) {
      const b = await body(req);
      return send(res, 200, texts(await agent.handle(m[1], str(b.text, 'text'))));
    }
  }

  // TMS webhook. We only take the AWB from it and read the facts from the TMS ourselves.
  if (post && path === '/api/webhooks/tms') {
    const b = await body(req);
    const awb = b.awb ?? b.data?.awb;
    send(res, 202, { ok: true });
    if (typeof awb === 'string' && KEY) startByAwb(KEY, awb).catch((e) => log('webhook.error', { error: String(e) }));
    return;
  }

  // Customer chat (the WhatsApp stand-in). The random conversation id is the access token.
  if ((m = path.match(/^\/api\/chat\/([\w-]+)$/))) {
    if (post) return send(res, 200, texts(await agent.handle(m[1], str((await body(req)).text, 'text').slice(0, 1000))));
    const c = store.get(m[1]);
    if (!c) throw new HttpError(404, 'Not found');
    return send(res, 200, { brand: c.ndr.brand, messages: c.messages });
  }

  if (path.startsWith('/api/ops/') || path === '/' || path === '/ops') checkOps(req);

  if (req.method === 'GET' && path === '/api/ops/conversations') {
    const all = store.all();
    return send(res, 200, { metrics: metrics(all), conversations: all.map(view) });
  }
  if (post && path === '/api/ops/pull') {
    if (!KEY) throw new HttpError(400, 'Set TMS_API_KEY first');
    const limit = Math.min(Number((await body(req)).limit) || 5, 10);
    return send(res, 200, { started: await pull(limit) });
  }
  if (post && path === '/api/ops/demo') {
    if (!KEY) throw new HttpError(400, 'Set TMS_API_KEY first');
    const b = await body(req);
    const r = await fetch(`${BASE}/v1/sandbox/ndr`, {
      method: 'POST', headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ reason_code: b.reason_code, language: b.language, customer_name: 'Demo Customer' }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) throw new HttpError(502, 'TMS could not create a demo NDR, try again');
    const started = await agent.start(KEY, await r.json() as any);
    return send(res, 200, view(started.conversation));
  }
  if (post && (m = path.match(/^\/api\/ops\/conversations\/([\w-]+)\/(takeover|message)$/))) {
    const b = await body(req);
    const c = m[2] === 'takeover' ? await agent.setTakeover(m[1], Boolean(b.on)) : await agent.opsMessage(m[1], str(b.text, 'text'));
    return send(res, 200, view(c));
  }

  if (req.method === 'GET' && PAGES[path]) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(await readFile(new URL('../public/' + PAGES[path], import.meta.url)));
    return;
  }
  throw new HttpError(404, 'Not found');
}

createServer((req, res) => {
  route(req, res).catch((e) => {
    const status = e instanceof HttpError ? e.status
      : e.message === 'NOT_FOUND' ? 404 : e.message === 'OPTED_OUT' ? 409
      : e instanceof TmsError ? (e.status === 401 || e.status === 404 ? e.status : 502) : 500;
    log('http.error', { path: (req.url ?? '').split('?')[0], status, error: String(e) });
    if (res.headersSent) return res.end();
    if (status === 401 && e instanceof HttpError) res.setHeader('www-authenticate', 'Basic realm="ops"');
    send(res, status, { error: status === 500 ? 'Internal error' : e.message });
  });
}).listen(Number(env.PORT ?? 3000), () => log('server.started', { port: env.PORT ?? 3000 }));

// Background jobs.
setInterval(() => {
  for (const c of store.all()) if (c.state === 'open' && !c.customerReplied) agent.remind(c.id, REMIND_MS).catch(() => {});
}, 30_000);

if (KEY) {
  if (env.PUBLIC_URL) tmsFor(KEY).registerWebhook(env.PUBLIC_URL + '/api/webhooks/tms').catch((e) => log('webhook.register_failed', { error: String(e) }));
  // Polling backs up the webhook, which the TMS team says drops events.
  let polling = false;
  setInterval(async () => {
    if (polling) return;
    polling = true;
    try { await pull(10, 60 * 60_000); } catch (e) { log('poll.error', { error: String(e) }); }
    polling = false;
  }, 5 * 60_000);
}
