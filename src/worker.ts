// The server, running on Cloudflare Workers: eval hooks, chat API, ops API, webhook, pages
// and a timer (cron) that sends reminders and polls the TMS.
import { timingSafeEqual } from 'node:crypto';
import { TmsClient, TmsError } from './tms.ts';
import { SupabaseStore } from './store.ts';
import { Agent } from './agent.ts';
import { metrics } from './metrics.ts';
import { pollNewNdrs } from './poll.ts';
import { asDemo, startFromOpenList } from './demo.ts';
import { log, maskPhone } from './mask.ts';
import type { Conversation, Lang, Ndr, Reason } from './types.ts';

export interface Env {
  ASSETS: { fetch(req: Request): Promise<Response> };
  SUPABASE_URL: string; SUPABASE_SECRET_KEY: string;
  TMS_BASE_URL: string; TMS_API_KEY?: string;
  EVAL_HOOKS?: string; OPS_PASSWORD?: string; REMINDER_MINUTES?: string;
}
interface Ctx { waitUntil(p: Promise<unknown>): void }

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

// Built fresh for every request: a Worker must not rely on memory between requests.
function app(env: Env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) throw new HttpError(503, 'Database is not configured');
  const store = new SupabaseStore(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY);
  const tmsFor = (apiKey: string, newChat = false) => new TmsClient({ baseUrl: env.TMS_BASE_URL, apiKey, gate: () => store.tmsSlot(apiKey, newChat) });
  const agent = new Agent(store, tmsFor);
  return { store, tmsFor, agent };
}
type App = ReturnType<typeof app>;

async function body(req: Request): Promise<Record<string, any>> {
  const raw = await req.text();
  if (raw.length > 20_000) throw new HttpError(413, 'Body too large');
  let data: unknown;
  try { data = raw ? JSON.parse(raw) : {}; } catch { throw new HttpError(400, 'Invalid JSON'); }
  // "null", "5" and "[]" are valid JSON too, but every route expects named fields.
  if (typeof data !== 'object' || data === null || Array.isArray(data)) throw new HttpError(400, 'Body must be a JSON object');
  return data as Record<string, any>;
}

const str = (v: unknown, name: string): string => {
  if (typeof v !== 'string' || !v.trim()) throw new HttpError(400, `${name} is required`);
  return v.trim();
};
const json = (data: unknown, status = 200) => Response.json(data, { status });
const texts = (messages: string[]) => ({ messages: messages.map((text) => ({ text })) });

// The reasons the landing page may ask for. Anything else becomes the first one.
const DEMO_REASONS: Reason[] = ['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'FUTURE_DELIVERY_REQUESTED', 'CUSTOMER_REFUSED', 'COD_NOT_READY'];
const DEMO_LANGS: Lang[] = ['en', 'hi', 'hinglish', 'ta'];
const DEMO_DOWN = 'The test system is down right now, so a test chat could not be started';

// What someone without the password sees at /ops after closing the browser's password box.
// The lock is unchanged: this page holds nothing from the console.
const LOCKED_PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Ops console: password needed</title>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#e4edf2;color:#101c26;font:18px/1.5 system-ui,sans-serif">
<main style="max-width:420px;margin:20px;padding:28px;background:#fff;border-radius:24px">
<h1 style="margin:0 0 8px;font-size:26px;line-height:1.2">The ops console needs a password</h1>
<p>It is for the delivery company's team, because it shows customer chats. The customer side needs no password.</p>
<p><a href="/ops" style="display:block;padding:13px;border-radius:24px;background:#101c26;color:#fff;text-align:center;text-decoration:none">Enter the password</a></p>
<p><a href="/" style="display:block;padding:13px;border-radius:24px;background:#ff5a1f;color:#101c26;text-align:center;text-decoration:none">Back to the home page and try a test chat</a></p>
</main></body></html>`;

// What the browser is allowed to see: no API key, phone masked.
const view = (c: Conversation) => {
  const { apiKey, ndr, ...rest } = c;
  return { ...rest, ndr: { ...ndr, customer: { ...ndr.customer, phone: maskPhone(ndr.customer.phone) } } };
};

function checkOps(req: Request, env: Env): void {
  if (!env.OPS_PASSWORD) return;
  const given = Buffer.from(req.headers.get('authorization') ?? '');
  const want = Buffer.from('Basic ' + Buffer.from('ops:' + env.OPS_PASSWORD).toString('base64'));
  if (given.length !== want.length || !timingSafeEqual(given, want)) throw new HttpError(401, 'Login required');
}

async function startByAwb({ tmsFor, agent }: App, apiKey: string, awb: string, options?: { testRun: boolean }) {
  const ndr = await tmsFor(apiKey, true).getNdr(awb);
  if (!ndr) throw new HttpError(404, 'No NDR for that AWB');
  return agent.start(apiKey, ndr, options);
}

// Asks the sandbox for a made-up failed delivery. Undefined (and a log line) if it gives none.
async function createSandboxNdr(env: Env, key: string, reason_code: unknown, language: unknown): Promise<Ndr | undefined> {
  try {
    const r = await fetch(`${env.TMS_BASE_URL}/v1/sandbox/ndr`, {
      method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ reason_code, language, customer_name: 'Demo Customer' }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const ndr = (await r.json()) as Ndr;
    if (!ndr?.awb || !ndr.customer) throw new Error('the answer was not an NDR');
    return ndr;
  } catch (e) {
    log('demo.create_failed', { error: String(e) });
    return undefined;
  }
}

// A new test chat: about a new sandbox delivery if possible, otherwise about an unused open one.
async function startDemo(env: Env, a: App, key: string, reason_code: unknown, language: unknown): Promise<Conversation> {
  const lang = DEMO_LANGS.find((l) => l === language);
  await a.store.tmsSlot(key, true);   // creating the test delivery is a TMS request too
  const created = await createSandboxNdr(env, key, reason_code, language);
  let chat: Conversation | undefined;
  try {
    chat = created && await a.agent.startNew(key, asDemo(created));
    chat ??= await startFromOpenList(a, key, { reason: DEMO_REASONS.find((r) => r === reason_code), lang });
  } catch (e) {
    // Only the TMS being down gets this message. A database error is ours and stays a 500.
    if (!(e instanceof TmsError)) throw e;
    log('demo.fallback_failed', { status: e.status, error: String(e) });
  }
  if (!chat) throw new HttpError(503, DEMO_DOWN);
  return chat;
}

// The console's "pull" button: contacts NDRs on one page of the open list that have no
// conversation yet. The timer uses pollNewNdrs (poll.ts) instead.
async function contactPage({ store, tmsFor, agent }: App, key: string, page: number, limit: number) {
  const { data } = await tmsFor(key, true).listNdrPage(page);
  let started = 0;
  for (const ndr of data) {
    if (started >= limit) break;
    if ((await store.findByAwb(key, ndr.awb))?.ndr.ndr_id === ndr.ndr_id) continue;
    await agent.start(key, ndr);
    started++;
  }
  return started;
}

const requireKey = (env: Env): string => {
  if (!env.TMS_API_KEY) throw new HttpError(400, 'Set TMS_API_KEY first');
  return env.TMS_API_KEY;
};

async function route(req: Request, env: Env, ctx: Ctx): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;
  const post = req.method === 'POST';
  let m: RegExpMatchArray | null;

  if (path === '/health') return json({ ok: true, database: Boolean(env.SUPABASE_SECRET_KEY) });

  // Test hooks used by the graders. Off unless EVAL_HOOKS=1.
  if (path.startsWith('/api/eval/')) {
    if (env.EVAL_HOOKS !== '1') throw new HttpError(404, 'Not found');
    if (post && path === '/api/eval/conversations') {
      const b = await body(req);
      const r = await startByAwb(app(env), str(b.tms_api_key, 'tms_api_key'), str(b.awb, 'awb'), { testRun: true });
      return json({ conversation_id: r.conversation.id, ...texts(r.messages) });
    }
    if (post && (m = path.match(/^\/api\/eval\/conversations\/([\w-]+)\/messages$/))) {
      const b = await body(req);
      return json(texts(await app(env).agent.handle(m[1], str(b.text, 'text'))));
    }
  }

  // TMS webhook. We only take the AWB from it and read the facts from the TMS ourselves.
  if (post && path === '/api/webhooks/tms') {
    const b = await body(req);
    const awb = b.awb ?? b.data?.awb;
    if (typeof awb === 'string' && env.TMS_API_KEY) {
      // Answer at once; finish the work after the response.
      ctx.waitUntil(startByAwb(app(env), env.TMS_API_KEY, awb).catch((e) => log('webhook.error', { error: String(e) })));
    }
    return json({ ok: true }, 202);
  }

  // Customer chat (the WhatsApp stand-in). The random conversation id is the access token.
  if ((m = path.match(/^\/api\/chat\/([\w-]+)$/))) {
    const { agent, store } = app(env);
    if (post) return json(texts(await agent.handle(m[1], str((await body(req)).text, 'text').slice(0, 1000))));
    const c = await store.get(m[1]);
    if (!c) throw new HttpError(404, 'Not found');
    return json({ brand: c.ndr.brand, state: c.state, messages: c.messages });
  }

  // The landing page's "Start a test chat" buttons. Public, so the visitor can only pick one of
  // the known reasons. It returns only the new chat's id, and is limited for everyone together.
  if (post && path === '/api/demo') {
    const key = requireKey(env);
    const a = app(env);
    if (!(await a.store.publicDemoSlot())) throw new HttpError(429, 'Too many test chats just now');
    const asked = (await body(req).catch(() => ({} as Record<string, unknown>))).reason_code;
    const reason = DEMO_REASONS.find((r) => r === asked) ?? DEMO_REASONS[0];
    return json({ id: (await startDemo(env, a, key, reason, 'en')).id });
  }

  if (path.startsWith('/api/ops/') || path === '/ops') checkOps(req, env);

  if (req.method === 'GET' && path === '/api/ops/conversations') {
    // The list shows the latest chats; the numbers count every real chat.
    const { store } = app(env);
    const [latest, real] = await Promise.all([store.recent(), store.real()]);
    return json({ metrics: metrics(real), conversations: latest.map(view) });
  }
  if (post && path === '/api/ops/pull') {
    const key = requireKey(env);
    const a = app(env);
    const limit = Math.min(Number((await body(req)).limit) || 3, 3);
    // Also tell the TMS where to send new NDRs.
    ctx.waitUntil(a.tmsFor(key, true).registerWebhook(url.origin + '/api/webhooks/tms').catch((e) => log('webhook.register_failed', { error: String(e) })));
    return json({ started: await contactPage(a, key, 1, limit) });
  }
  if (post && path === '/api/ops/demo') {
    const key = requireKey(env);
    const b = await body(req);
    return json(view(await startDemo(env, app(env), key, b.reason_code, b.language)));
  }
  if (post && (m = path.match(/^\/api\/ops\/conversations\/([\w-]+)\/(takeover|message)$/))) {
    const b = await body(req);
    const { agent } = app(env);
    const c = m[2] === 'takeover' ? await agent.setTakeover(m[1], Boolean(b.on)) : await agent.opsMessage(m[1], str(b.text, 'text'));
    return json(view(c));
  }

  // Pages from the public/ folder.
  if (req.method === 'GET' && (path === '/' || path === '/ops' || path === '/chat')) {
    return env.ASSETS.fetch(new Request(new URL(path === '/' ? '/landing' : path, url)));
  }
  if (req.method === 'GET' && path.startsWith('/site/')) return env.ASSETS.fetch(req);   // font and scroll library
  throw new HttpError(404, 'Not found');
}

export default {
  async fetch(req: Request, env: Env, ctx: Ctx): Promise<Response> {
    // Link checkers and uptime monitors send HEAD: same answer as GET, without the body.
    if (req.method === 'HEAD') {
      const { status, headers } = await this.fetch(new Request(req.url, { headers: req.headers }), env, ctx);
      return new Response(null, { status, headers });
    }
    try {
      return await route(req, env, ctx);
    } catch (e: any) {
      const status = e instanceof HttpError ? e.status
        : e.message === 'NOT_FOUND' ? 404 : e.message === 'OPTED_OUT' ? 409 : e.message === 'BUSY' ? 503
        : e instanceof TmsError ? (e.status === 401 || e.status === 404 ? e.status : 502) : 500;
      log('http.error', { path: new URL(req.url).pathname, status, error: String(e) });
      const res = status === 401 && new URL(req.url).pathname === '/ops'
        ? new Response(LOCKED_PAGE, { status, headers: { 'content-type': 'text/html; charset=utf-8' } })
        : json({ error: status === 500 ? 'Internal error' : e.message }, status);
      if (status === 401 && e instanceof HttpError) res.headers.set('www-authenticate', 'Basic realm="ops"');
      return res;
    }
  },

  // Runs every minute (see wrangler.jsonc).
  async scheduled(event: { scheduledTime: number }, env: Env): Promise<void> {
    const a = app(env);
    const wait = Number(env.REMINDER_MINUTES ?? 30) * 60_000;
    for (const c of await a.store.waitingForReply(new Date(Date.now() - wait).toISOString(), 4)) {
      await a.agent.remind(c.id, wait).catch((e) => log('reminder.error', { error: String(e) }));
    }
    // Polling backs up the webhook, which the TMS team says drops events. Every second minute.
    const minute = Math.floor(event.scheduledTime / 60_000);
    if (env.TMS_API_KEY && minute % 2 === 0) {
      await pollNewNdrs(a, env.TMS_API_KEY).catch((e) => log('poll.error', { error: String(e) }));
    }
  },
};
