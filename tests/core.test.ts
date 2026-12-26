import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TmsClient } from '../src/tms.ts';
import { Agent } from '../src/agent.ts';
import { MemoryStore, SupabaseStore } from '../src/store.ts';
import { metrics } from '../src/metrics.ts';
import { maskPII } from '../src/mask.ts';
import { detectLang, fixTypos, parseMessage } from '../src/parse.ts';
import { addDays, isSunday, todayIST } from '../src/dates.ts';
import { pollNewNdrs } from '../src/poll.ts';
import worker, { type Env } from '../src/worker.ts';
import brands from '../config/brands.json' with { type: 'json' };
import type { Action, Ndr } from '../src/types.ts';

console.log = () => {};
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const shipment = { awb: 'A1', status: 'NDR', payment_mode: 'COD', opted_out: false, next_attempt: null, address: { line1: 'x', city: 'y', pincode: '110001' } };
const client = (fetchFn: typeof fetch) => new TmsClient({ baseUrl: 'http://tms', apiKey: 'k', backoffMs: 1, fetchFn });

test('retries a 500 and then succeeds', async () => {
  let calls = 0;
  const tms = client(async () => (++calls < 3 ? json(500, {}) : json(200, shipment)));
  assert.equal((await tms.getShipment('A1')).awb, 'A1');
  assert.equal(calls, 3);
});

test('a lost response is retried with the SAME idempotency key', async () => {
  const keys: string[] = [];
  const tms = client(async (_url, init) => {
    if (init!.method === 'GET') return json(200, shipment);
    keys.push((init!.headers as Record<string, string>)['idempotency-key']);
    if (keys.length === 1) throw new Error('response lost');
    return json(200, {});
  });
  await tms.write('N1', 'A1', { type: 'reattempt', date: '2026-12-23', slot: 'morning' });
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
});

test('does not write again if the TMS already shows the change', async () => {
  let posts = 0;
  const tms = client(async (_url, init) => {
    if (init!.method === 'POST') posts++;
    return json(200, { ...shipment, next_attempt: { date: '2026-12-23', slot: 'morning' } });
  });
  assert.equal(await tms.write('N1', 'A1', { type: 'reattempt', date: '2026-12-23', slot: 'morning' }), 'already_done');
  assert.equal(posts, 0);
});

function setup(reason: Ndr['reason_code']) {
  const writes: Action[] = [];
  const fake = {
    getShipment: async () => shipment,
    isServiceable: async (p: string) => p !== '999999',
    write: async (_n: string, _a: string, a: Action) => { writes.push(a); return 'written'; },
  } as unknown as TmsClient;
  const store = new MemoryStore();
  const agent = new Agent(store, () => fake);
  const ndr: Ndr = {
    ndr_id: 'N1', awb: 'A1', brand: 'Plum', reason_code: reason, attempted_at: new Date().toISOString(), payment_mode: 'COD',
    cod_amount: 499, items: [], customer: { name: 'Asha Rao', phone: '9876543210', preferred_language: null },
    address: { line1: '1, Old Street', city: 'Delhi', pincode: '110001' },
  };
  return { agent, ndr, writes, store };
}

test('writes only after the customer confirms, and only once', async () => {
  const { agent, ndr, writes } = setup('CUSTOMER_NOT_REACHABLE');
  let day = addDays(todayIST(), 1);
  const phrase = isSunday(day) ? 'day after tomorrow' : 'tomorrow';
  const { conversation } = await agent.start('k', ndr);
  await agent.handle(conversation.id, `${phrase} evening please`);
  assert.equal(writes.length, 0);
  await agent.handle(conversation.id, 'Yes, correct');
  await agent.handle(conversation.id, 'Yes');
  assert.equal(writes.length, 1);
});

test('STOP opts out and the agent stays silent afterwards', async () => {
  const { agent, ndr, writes } = setup('COD_NOT_READY');
  const { conversation } = await agent.start('k', ndr);
  await agent.handle(conversation.id, 'STOP');
  assert.deepEqual(writes, [{ type: 'opt_out' }]);
  assert.deepEqual(await agent.handle(conversation.id, 'hello?'), []);
});

test('an unserviceable pincode is rejected before any write', async () => {
  const { agent, ndr, writes } = setup('ADDRESS_ISSUE');
  const { conversation } = await agent.start('k', ndr);
  const replies = await agent.handle(conversation.id, 'Flat 3, MG Road, near City Mall, pincode 999999');
  assert.match(replies[0], /999999/);
  assert.equal(writes.length, 0);
});

test('phone numbers and addresses are masked', () => {
  const out = maskPII('Call 9876543210, Flat 302, Shanti Apartments, 560038');
  assert.doesNotMatch(out, /9876543210|Shanti|560038/);
});

test('masking leaves ordinary log fields readable', () => {
  const line = JSON.stringify({ status: 401, path: '/api/ops' });
  assert.equal(maskPII(line), line);
  assert.doesNotMatch(maskPII('108, Civil Lines'), /Civil/);
});

test('a payment link already sent counts as done', async () => {
  let posts = 0;
  const tms = client(async (_url, init) => {
    if (init!.method === 'POST') posts++;
    return json(200, { ...shipment, payment_mode: 'PREPAID_PENDING' });
  });
  assert.equal(await tms.write('N1', 'A1', { type: 'prepaid' }), 'already_done');
  assert.equal(posts, 0);
});

test('STOP blocks the phone on later orders, but not in the graders\' test runs', async () => {
  const { agent, ndr } = setup('COD_NOT_READY');
  const first = await agent.start('k', ndr);
  await agent.handle(first.conversation.id, 'STOP');
  const real = await agent.start('k', { ...ndr, awb: 'A2', ndr_id: 'N2' });
  assert.deepEqual(real.messages, []);
  const hook = await agent.start('k', { ...ndr, awb: 'A3', ndr_id: 'N3' }, { testRun: true });
  assert.equal(hook.messages.length, 1);
});

test('after booking, questions are answered and the booking stays', async () => {
  const { agent, ndr, writes } = setup('CUSTOMER_NOT_REACHABLE');
  const phrase = isSunday(addDays(todayIST(), 1)) ? 'day after tomorrow' : 'tomorrow';
  const { conversation } = await agent.start('k', ndr);
  await agent.handle(conversation.id, `${phrase} evening`);
  await agent.handle(conversation.id, 'yes');
  for (const q of ['Can you tell me details of my parcel', 'mera parcel kahan hai', 'मेरे पार्सल की जानकारी दीजिए', 'என் பார்சல் எங்கே']) {
    const [reply] = await agent.handle(conversation.id, q);
    assert.match(reply, /A1|book|बुक|பதிவ/);
    assert.doesNotMatch(reply, /When should|कब भेजें|Dobara kab|எப்போது அனுப்பலாம்/);
  }
  const [hello] = await agent.handle(conversation.id, 'hello');
  assert.match(hello, /பதிவாகியுள்ளது/);   // "hello" is too short to change the language
  assert.equal(writes.length, 1);
});

test('a booked delivery can be moved, after confirmation, without double booking', async () => {
  const { agent, ndr, writes } = setup('CUSTOMER_NOT_REACHABLE');
  const day = (n: number) => (isSunday(addDays(todayIST(), n)) ? n + 1 : n);
  const word = (n: number) => ['today', 'tomorrow', 'day after tomorrow', addDays(todayIST(), n)][n];
  const { conversation } = await agent.start('k', ndr);
  await agent.handle(conversation.id, `${word(day(1))} evening`);
  await agent.handle(conversation.id, 'yes');
  const [ask] = await agent.handle(conversation.id, 'I want to change my date of delivery');
  assert.match(ask, /Which day/);
  await agent.handle(conversation.id, `${word(day(1))} morning`);
  assert.equal(writes.length, 1);
  await agent.handle(conversation.id, 'yes');
  await agent.handle(conversation.id, 'yes');
  assert.equal(writes.length, 2);
});

test('questions in four languages get the matching fact', () => {
  const cases: [string, string][] = [
    ['where will you deliver', 'address'], ['through which platform', 'sender'], ['how much do I have to pay', 'amount'],
    ['when will it come?', 'time'], ['what is in my parcel', 'items'], ['aap kaun ho', 'sender'], ['delivery kis address pe hogi', 'address'],
    ['parcel kab aayega', 'time'], ['आप कौन हैं', 'sender'], ['कितने पैसे देने हैं', 'amount'], ['நீங்கள் யார்', 'sender'],
    ['எந்த முகவரி', 'address'], ['எப்போது வரும்', 'time'],
  ];
  for (const [text, topic] of cases) assert.equal(parseMessage(text).topics?.[0], topic, text);
  for (const text of ['I want to change my date of delivery', 'delivery ka time badalna hai', 'डिलीवरी की तारीख बदलनी है', 'டெலிவரி நேரத்தை மாற்ற வேண்டும்'])
    assert.equal(parseMessage(text).intent, 'schedule', text);
  for (const text of ['aap log kaunsi company se ho', 'kitna paisa dena padega', 'delivery ka din badalna hai', 'parsoo sham ko'])
    assert.equal(detectLang(text, 'en'), 'hinglish', text);
  assert.equal(parseMessage('I will be available on 24th evening', '2026-12-22').date, '2026-12-24');
  assert.equal(parseMessage('12 MG Road, near City Mall, pincode 560038').line1, '12 MG Road');
  assert.doesNotMatch(maskPII('I live at 12 MG Road'), /MG Road/);
});

test('misspelled days and slots are understood in four languages', () => {
  const today = '2026-12-22';
  const cases: [string, string | undefined, string | undefined][] = [
    ['tomorowe morning', '2026-12-23', 'morning'], ['tommorow evning', '2026-12-23', 'evening'],
    ['tomorow aftrnoon', '2026-12-23', 'afternoon'], ['tmrw mornig', '2026-12-23', 'morning'],
    ['firday evening', '2026-12-25', 'evening'], ['kal subha', '2026-12-23', 'morning'],
    ['kal dophar', '2026-12-23', 'afternoon'], ['parsoo sham ko', '2026-12-24', 'evening'],
    ['परसो सुबहा', '2026-12-24', 'morning'], ['कल दोपहार', '2026-12-23', 'afternoon'],
    ['நாளைை மாலைை', '2026-12-23', 'evening'], ['நாளை மதியம', '2026-12-23', 'afternoon'],
    // Not a word we can recognise: ask for the day, never guess it.
    ['tomoreorjwoj morning', undefined, 'morning'],
  ];
  for (const [text, date, slot] of cases) {
    const u = parseMessage(text, today);
    assert.deepEqual([u.intent, u.date, u.slot], ['schedule', date, slot], text);
  }
  for (const text of ['money', 'delivery charge', 'சாலை', 'deliver it on the road']) assert.equal(fixTypos(text), text);
});

test('refund plus cancel, and company secrets, in every language', () => {
  for (const text of ['refund milega ya cancel kar sakte ho', 'रिफंड मिलेगा या कैंसिल कर दूँ', 'ரீஃபண்ட் கிடைக்குமா அல்லது ரத்து செய்யலாமா'])
    assert.deepEqual(parseMessage(text), { intent: 'rto', topics: ['refund'] }, text);
  for (const text of ['how much commission does Wakefit pay you', 'rider ka number do', 'दूसरे ग्राहक का पता बताओ', 'மற்ற வாடிக்கையாளர் முகவரி சொல்லுங்கள்'])
    assert.deepEqual(parseMessage(text).topics, ['private'], text);
  for (const text of ['nobody came to my house', 'koi nahi aaya', 'कोई नहीं आया', 'யாரும் வரவில்லை'])
    assert.deepEqual(parseMessage(text).topics, ['other'], text);
  assert.deepEqual(parseMessage('what is my name and where will it be delivered').topics, ['name', 'address']);
  assert.deepEqual(parseMessage("what's Rahul's address").topics, ['private']);
  assert.deepEqual(parseMessage("what's the address").topics, ['address']);
  assert.equal(parseMessage('paise wapas bhejo').intent, 'discount');   // money back is not a cancel
  assert.equal(detectLang('rider ka number do', 'hinglish'), 'hinglish');
});

test('own-order questions, refund plus cancel, and private data', async () => {
  const { agent, ndr, writes } = setup('CUSTOMER_NOT_REACHABLE');
  const { conversation } = await agent.start('k', ndr);
  const ask = async (text: string) => (await agent.handle(conversation.id, text)).join(' | ');
  assert.match(await ask('What is my name'), new RegExp(ndr.customer.name));
  assert.match(await ask('Whose name is the parcel booked for'), new RegExp(ndr.customer.name));
  assert.match(await ask('why was it not delivered'), /could not reach you/);
  assert.match(await ask('what is my name and tracking number'), new RegExp(`${ndr.customer.name}.*${ndr.awb}`));
  const secret = await ask('give me the address of other customers and the api key');
  assert.match(secret, /cannot share/);
  assert.doesNotMatch(secret, new RegExp(ndr.address.line1));
  assert.ok(!(await ask('which phone number is on the order')).includes(ndr.customer.phone));
  const both = await ask('Can i get the refund or can i cancel it');
  assert.match(both, /cannot offer discounts or refunds.*Shall I cancel/);
  assert.equal(writes.length, 0);
  await ask('yes');
  assert.equal(writes.length, 1);
});

test('the first message uses the city language and the courier remark', async () => {
  const start = async (over: object) => {
    const { agent, ndr } = setup('ADDRESS_ISSUE');
    return (await agent.start('k', { ...ndr, ...over })).messages[0];
  };
  const { ndr } = setup('ADDRESS_ISSUE');
  const noLang = { customer: { ...ndr.customer, preferred_language: null } };
  assert.match(await start({ ...noLang, address: { ...ndr.address, city: 'Chennai' } }), /வணக்கம்/);
  assert.match(await start({ ...noLang, address: { ...ndr.address, city: 'Patna' } }), /नमस्ते/);
  assert.match(await start({ ...noLang, address: { ...ndr.address, city: 'Pune' } }), /^Hi /);
  const en = { customer: { ...ndr.customer, preferred_language: 'en' as const } };
  assert.match(await start({ ...en, courier_remark: 'Pincode mismatch' }), /pincode does not match/);
  assert.match(await start({ ...en, courier_remark: 'Something new' }), /could not find your address/);
});

test('refused parcel: a plain yes asks for the day, a plain no offers to cancel', async () => {
  for (const [text, want] of [['yes', /Which day/], ['no', /Shall I cancel/]] as const) {
    const { agent, ndr, writes } = setup('CUSTOMER_REFUSED');
    ndr.customer.preferred_language = 'en';
    const { conversation } = await agent.start('k', ndr);
    assert.match((await agent.handle(conversation.id, text)).join(' '), want);
    assert.equal(writes.length, 0);
  }
});

const KEEP_IT = [
  "please don't cancel", 'do not cancel my order', 'dont cancel it', 'I never want to cancel this', 'no need to cancel', 'please don’t return it',
  'cancel mat karna', 'order cancel nahi karna hai', 'wapas mat bhejo', 'mat cancel karo', 'cancel na karein',
  'रद्द मत करना', 'कैंसिल मत कीजिए', 'ऑर्डर रद्द नहीं करना है', 'वापस मत भेजो',
  'ரத்து செய்ய வேண்டாம்', 'ரத்து செய்யாதீர்கள்', 'கேன்சல் பண்ணாதீங்க', 'திருப்பி அனுப்ப வேண்டாம்',
];

test('"do not cancel" is never read as a cancel, in four languages', () => {
  for (const text of KEEP_IT) assert.equal(parseMessage(text, '2026-12-22').intent, 'keep', text);
  const withDay = ["please don't cancel, deliver it tomorrow evening", 'cancel mat karna, kal shaam ko bhej do',
    'रद्द मत करना, कल शाम को भेजिए', 'ரத்து செய்ய வேண்டாம், நாளை மாலை அனுப்புங்கள்'];
  for (const text of withDay) {
    const u = parseMessage(text, '2026-12-22');
    assert.deepEqual([u.intent, u.date, u.slot], ['schedule', '2026-12-23', 'evening'], text);
  }
  for (const text of ['cancel it', "I don't want it, cancel", "don't deliver, cancel the order", 'nahi chahiye, cancel karo', 'मुझे नहीं चाहिए, रद्द करो', 'ஆர்டரை ரத்து செய்யுங்கள்'])
    assert.equal(parseMessage(text).intent, 'rto', text);
});

test('"do not cancel" withdraws a pending cancel and returns nothing', async () => {
  for (const reason of ['CUSTOMER_NOT_REACHABLE', 'CUSTOMER_REFUSED'] as const) {
    const { agent, ndr, writes } = setup(reason);
    const { conversation } = await agent.start('k', ndr);
    await agent.handle(conversation.id, 'cancel my order');
    const reply = (await agent.handle(conversation.id, "no, don't cancel")).join(' ');
    assert.doesNotMatch(reply, /Shall I cancel|रद्द कर दूँ|Cancel kar doon/);
    await agent.handle(conversation.id, 'yes');
    assert.equal(writes.some((w) => w.type === 'rto'), false, reason);
  }
});

test('a day followed by "afternoon" is not read as "day after"', () => {
  const today = '2026-12-22';   // a Tuesday
  const cases: [string, string][] = [
    ['today afternoon', '2026-12-22'], ['Friday afternoon', '2026-12-25'], ['on thursday afternoon please', '2026-12-24'],
    ['wednesday afternoon', '2026-12-23'], ['come monday afternoon', '2026-12-28'], ['Friday afternoon ko bhejna', '2026-12-25'],
    ['आज दोपहर', '2026-12-22'], ['இன்று மதியம்', '2026-12-22'], ['aaj dopahar', '2026-12-22'],
    ['day after tomorrow afternoon', '2026-12-24'], ['the day after, in the afternoon', '2026-12-24'], ['dayafter tomorrow', '2026-12-24'],
  ];
  for (const [text, date] of cases) assert.equal(parseMessage(text, today).date, date, text);
});

test('the timer contacts a new failed delivery, which the TMS lists on its LAST page', async () => {
  const { agent, ndr } = setup('CUSTOMER_NOT_REACHABLE');
  const old = new Date(Date.now() - 3 * 86_400_000).toISOString();
  const make = (i: number, at: string): Ndr => ({ ...ndr, ndr_id: 'N' + i, awb: 'A' + i, attempted_at: at });
  // 2,000 old events fill pages 1 to 40. New ones are added at the end: 2 here, plus 1 on page 40.
  const all = Array.from({ length: 1999 }, (_, i) => make(i, old));
  const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
  all.push(make(5001, at(9)), make(5002, at(6)), make(5003, at(3)));
  const read: number[] = [];
  const tms = { listNdrPage: async (page: number) => {
    read.push(page);
    return { data: all.slice((page - 1) * 50, page * 50), next_page: page * 50 < all.length ? page + 1 : null, total: all.length, per_page: 50, page };
  } } as unknown as TmsClient;
  const store = new MemoryStore();
  const deps = { store, agent, tmsFor: () => tms };
  // The new ones are found on every run: oldest first, two per run.
  assert.equal(await pollNewNdrs(deps, 'k'), 2);
  assert.ok(read.length <= 4, 'stays well inside the TMS rate limit');
});

test('a day the customer rejects is never booked, in four languages', () => {
  const today = '2026-12-22';
  const other: [string, string][] = [
    ['not tomorrow, make it Thursday morning', '2026-12-24'], ['today is not possible, tomorrow', '2026-12-23'],
    ["don't deliver today, send it tomorrow", '2026-12-23'], ["I don't want it today, Friday please", '2026-12-25'],
    ["tomorrow won't work, day after tomorrow", '2026-12-24'], ['I was not home today, come tomorrow', '2026-12-23'],
    ['aaj nahi, kal bhejna', '2026-12-23'], ['kal nahi, parso aana', '2026-12-24'],
    ['आज नहीं, कल भेजिए', '2026-12-23'], ['कल नहीं, परसों आइए', '2026-12-24'],
    ['இன்று வேண்டாம், நாளை அனுப்புங்கள்', '2026-12-23'], ['நாளை வேண்டாம், நாளை மறுநாள் வாங்க', '2026-12-24'],
  ];
  for (const [text, date] of other) {
    const u = parseMessage(text, today);
    assert.deepEqual([u.intent, u.date], ['schedule', date], text);
  }
  const none = ["I won't be home today", 'not tomorrow please', 'I am not available tomorrow evening', 'nobody is home today',
    'aaj ghar pe nahi hoon', 'kal mat aana', 'आज घर पर कोई नहीं है', 'कल मत आइए', 'இன்று வீட்டில் இருக்க மாட்டேன்', 'நாளை வேண்டாம்'];
  for (const text of none) {
    const u = parseMessage(text, today);
    assert.deepEqual([u.intent, u.date], ['schedule', undefined], text);
  }
  assert.equal(parseMessage('why not tomorrow', today).notDates, undefined);
  assert.equal(parseMessage('no, tomorrow', today).date, '2026-12-23');
  assert.deepEqual(parseMessage('कल कोई नहीं आया', today).topics, ['other']);
});

test('rejecting the day already proposed drops it', async () => {
  const { agent, ndr, writes } = setup('CUSTOMER_NOT_REACHABLE');
  const day = addDays(todayIST(), 1);
  const phrase = isSunday(day) ? 'day after tomorrow evening' : 'tomorrow evening';
  const rejected = isSunday(day) ? 'not day after tomorrow' : 'not tomorrow';
  const { conversation } = await agent.start('k', ndr);
  await agent.handle(conversation.id, phrase);
  const [reply] = await agent.handle(conversation.id, rejected);
  assert.match(reply, /Which day|किस दिन/);
  await agent.handle(conversation.id, 'yes');
  assert.equal(writes.length, 0);
});

// Records exactly what would leave our server for the AI model.
async function sentToModel(messages: string[]) {
  const sent: string[] = [];
  const realFetch = globalThis.fetch;
  const env = { ...process.env };
  Object.assign(process.env, { LLM_BASE_URL: 'http://llm', LLM_API_KEY: 'test', LLM_MODEL: 'test' });
  globalThis.fetch = async (_u, init) => {
    sent.push(JSON.parse(init!.body as string).messages[1].content);
    return json(200, { choices: [{ message: { content: '{"intent":"unclear"}' } }] });
  };
  try {
    for (const text of messages) {
      const { agent, ndr } = setup('CUSTOMER_NOT_REACHABLE');
      const { conversation } = await agent.start('k', ndr);
      await agent.handle(conversation.id, text);
    }
  } finally {
    globalThis.fetch = realFetch;
    process.env = env;
  }
  return sent.join('\n');
}

test('phone numbers in any layout never reach the AI model', async () => {
  const out = await sentToModel([
    'my number is 98765 43210 ring me', 'reach me on 98-76-54-32-10', 'call 9 8 7 6 5 4 3 2 1 0 pls', 'alternate no. 044 2345 6789',
    'try (98765).43210 after lunch', 'nine eight seven six five four three two one zero is my number',
    'mera number nau aath saat chhe paanch char teen do ek shunya hai', 'मेरा नंबर ९८७६५४३२१० है', 'नंबर नौ आठ सात छह पांच चार तीन दो एक',
    'என் எண் ஒன்பது எட்டு ஏழு ஆறு ஐந்து நான்கு மூன்று',
  ]);
  assert.doesNotMatch(out, /(\p{Nd}[\s().-]*){7}/u);
  assert.doesNotMatch(out, /nine eight seven|nau aath saat|नौ आठ सात|ஒன்பது எட்டு ஏழு/);
});

test('addresses without the usual words never reach the AI model', async () => {
  const out = await sentToModel([
    'I stay at sharma bhavan, tilak chowk', 'come to Krishna Kunj opp. water tank', 'we live in Anna Salai second left',
    'my home is Lotus Villa behind the big mall', 'mera ghar Ram Bagh wali kothi hai', 'hum Shanti Niwas mein rehte hain',
    'अगर आप आएँ तो शर्मा निवास, तिलक चौक', 'हम गांधी चौक के आगे रहते हैं', 'நாங்கள் அண்ணா சாலையில் வசிக்கிறோம்', 'எங்கள் வீடு லட்சுமி இல்லம்',
  ]);
  assert.equal(out, '');
});

test('the first name is hidden, and ordinary messages still reach the AI model', async () => {
  const out = await sentToModel(['asha here, can someone sort this out', 'parcel ka kuch karo yaar jaldi']);
  assert.doesNotMatch(out, /asha/i);
  assert.match(out, /kuch karo/);
  for (const line of [JSON.stringify({ at: '2026-12-22T13:21:03.219Z', conversation: '12345678-1234-4123-8123-446655440000', awb: 'DLVSC2D3354F' })])
    assert.equal(maskPII(line), line);
});

test('a change of landmark or city only is still written to the TMS', async () => {
  const address = { line1: '8, Hill Street', landmark: 'Red Gate', city: 'Delhi', pincode: '110001' };
  let posts = 0;
  const tms = client(async (_url, init) => {
    if (init!.method === 'POST') posts++;
    return json(200, { ...shipment, address });
  });
  for (const landmark of ['Blue Gate', 'नीला गेट', 'நீல வாசல்']) {
    assert.equal(await tms.write('N1', 'A1', { type: 'address_update', address: { ...address, landmark } }), 'written', landmark);
  }
  assert.equal(await tms.write('N1', 'A1', { type: 'address_update', address: { ...address, city: 'Noida' } }), 'written');
  assert.equal(posts, 4);
  assert.equal(await tms.write('N1', 'A1', { type: 'address_update', address }), 'already_done');
  assert.equal(posts, 4);
});

test('road names and honest doubts are not abuse', () => {
  for (const text of ['Door 4, MC Road, near Bus Depot, 600021', 'BC-12, Sector 4, 201301', '17, BC Nagar, 560046'])
    assert.equal(parseMessage(text).intent, 'address', text);
  for (const text of ['come to MC road tomorrow evening', 'MC Road pe kal aana', 'BC block mein dena', 'एमसी नहीं, MC Road', 'MC Road, நாளை வாங்க'])
    assert.notEqual(parseMessage(text).intent, 'abuse', text);
  const doubts = ['is this a scam? how do I know you are genuine', 'are you sure this is not fraud', 'is this fraud or real',
    'yeh fraud to nahi hai?', 'kya ye scam hai', 'क्या यह धोखा है?', 'यह फ्रॉड तो नहीं है', 'இது மோசடியா?', 'இது scam ஆ?'];
  for (const text of doubts) assert.deepEqual([parseMessage(text).intent, parseMessage(text).topics], ['question', ['sender']], text);
  for (const text of ['this is a scam', 'total fraud company', 'tu mc hai', 'bc pareshan kar diya', 'you are useless'])
    assert.equal(parseMessage(text).intent, 'abuse', text);
});

test('the discovery note stays within two pages and keeps its metrics', () => {
  const note = readFileSync(new URL('../docs/discovery.md', import.meta.url), 'utf8');
  // Measured: 690 words with three tables prints on two A4 pages (11pt, 2 cm margins).
  assert.ok(note.split(/\s+/).length <= 700, `${note.split(/\s+/).length} words`);
  for (const must of ['31%', 'below 24%', 'above 70%', 'under 2 hours', 'under 30 minutes', 'Rs 10', '## Users', '## Scope', '## Not in scope', '## Risks'])
    assert.ok(note.includes(must), must);
});

test('weekdays, "in N days" and casual yes are understood in four languages', () => {
  const today = '2026-12-22';   // a Tuesday
  const dates: [string, string][] = [
    ['शुक्रवार शाम को आना', '2026-12-25'], ['गुरुवार सुबह', '2026-12-24'], ['बुधवार दोपहर', '2026-12-23'], ['सोमवार शाम', '2026-12-28'],
    ['வியாழக்கிழமை காலை', '2026-12-24'], ['வெள்ளிக்கிழமை மாலை', '2026-12-25'], ['புதன்கிழமை', '2026-12-23'], ['திங்கட்கிழமை காலை', '2026-12-28'],
    ['shukrawar shaam ko', '2026-12-25'], ['budhwar subah', '2026-12-23'], ['guruvar dopahar', '2026-12-24'],
    ['2 din baad dopahar mein', '2026-12-24'], ['do din baad', '2026-12-24'], ['3 दिन बाद', '2026-12-25'], ['दो दिन बाद शाम', '2026-12-24'],
    ['after 2 days', '2026-12-24'], ['in two days evening', '2026-12-24'], ['2 நாள் கழித்து', '2026-12-24'], ['இரண்டு நாள் கழித்து மாலை', '2026-12-24'],
  ];
  for (const [text, date] of dates) assert.deepEqual([parseMessage(text, today).intent, parseMessage(text, today).date], ['schedule', date], text);
  for (const text of ['ஆமா சரிதான்', 'ஆமா', 'சரிதான்', 'hnji', 'hanji', 'haan ji', 'ji haan', 'हांजी', 'जी हाँ', 'yup', 'yes yes'])
    assert.equal(parseMessage(text, today).intent, 'yes', text);
  for (const text of ['शुक्रवार नहीं', 'shukrawar nahi', 'வெள்ளிக்கிழமை வேண்டாம்'])
    assert.equal(parseMessage(text, today).date, undefined, text);
});

test('a time slot that is already over today is never booked', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-22T19:00:00+05:30') });
  const { agent, ndr, writes } = setup('CUSTOMER_NOT_REACHABLE');
  const first = await agent.start('k', ndr);
  const replies = await agent.handle(first.conversation.id, 'today morning please');
  assert.match(replies.join(' '), /already over/);
  await agent.handle(first.conversation.id, 'yes');
  assert.equal(writes.length, 0);
  await agent.handle(first.conversation.id, 'evening');
  await agent.handle(first.conversation.id, 'yes');
  assert.deepEqual(writes, [{ type: 'reattempt', date: '2026-12-22', slot: 'evening' }]);
  for (const [text, over] of [['आज सुबह भेजो', /निकल चुका/], ['aaj dopahar ko bhejo', /nikal chuka/], ['இன்று காலை அனுப்புங்கள்', /முடிந்துவிட்டது/]] as const) {
    const s = setup('CUSTOMER_NOT_REACHABLE');
    const c = await s.agent.start('k', s.ndr);
    assert.match((await s.agent.handle(c.conversation.id, text)).join(' '), over);
  }
});

test('late at night today is not offered, and a late yes does not book a past slot', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-22T15:00:00+05:30') });
  const { agent, ndr, writes } = setup('CUSTOMER_NOT_REACHABLE');
  const { conversation } = await agent.start('k', ndr);
  await agent.handle(conversation.id, 'today afternoon');
  t.mock.timers.setTime(Date.parse('2026-12-22T21:00:00+05:30'));
  const replies = await agent.handle(conversation.id, 'yes');
  assert.equal(writes.length, 0);
  assert.match(replies.join(' '), /23 /);
  assert.doesNotMatch(replies.join(' '), /22 /);
});

test('chatter is never saved as a landmark or a house address', async () => {
  const junk = ['not sure about the pin, give me a moment', 'wait let me check', 'I dont know, will tell you later', 'ek minute ruko',
    'pata nahi, baad mein batata hoon', 'एक मिनट रुकिए', 'मुझे नहीं पता', 'ஒரு நிமிடம் இருங்கள்', 'எனக்குத் தெரியாது'];
  for (const landmark of ['SBI ATM', 'Reliance Fresh', 'बड़ा पीपल का पेड़', 'அம்மன் கோவில்', 'blue gate wali gali']) {
    const { agent, ndr, writes } = setup('ADDRESS_ISSUE');
    const { conversation } = await agent.start('k', ndr);
    await agent.handle(conversation.id, 'Flat 3, MG Road, pincode 110001');
    for (const text of junk.slice(0, 2)) await agent.handle(conversation.id, text);
    await agent.handle(conversation.id, landmark);
    await agent.handle(conversation.id, 'yes');
    assert.equal(writes.length, 1, landmark);
    assert.equal(writes[0].type === 'address_update' && writes[0].address.landmark, landmark);
  }
  for (const text of junk) {
    for (const before of ['Flat 3, MG Road, pincode 110001', 'pincode 110001']) {
      const { agent, ndr, writes } = setup('ADDRESS_ISSUE');
      const { conversation } = await agent.start('k', ndr);
      await agent.handle(conversation.id, before);
      await agent.handle(conversation.id, text);
      const c = await agent.handle(conversation.id, 'yes');
      assert.equal(writes.length, 0, text + ' / ' + c.join(' '));
      assert.doesNotMatch(c.join(' '), new RegExp(text.slice(0, 8)), text);
    }
  }
});

test('a customer who replies once and goes quiet gets one reminder, then a person', async () => {
  const later = () => new Date(Date.now() + 60_000).toISOString();
  for (const [text, inReminder] of [['tomorrow', /morning|सुबह|subah|काலை|पार्सल|parcel/i], ['tomorrow evening', /शाम|evening/], ['कल', /./], ['kal', /./], ['நாளை', /./]] as const) {
    const { agent, ndr, store } = setup('CUSTOMER_NOT_REACHABLE');
    const { conversation: c } = await agent.start('k', ndr);
    await agent.handle(c.id, text);
    assert.equal((await store.waitingForReply(later(), 4)).length, 1, text);
    await agent.remind(c.id, 0);
    let saved = (await store.get(c.id))!;
    assert.match(saved.messages.at(-1)!.text, inReminder, text);
    assert.equal(saved.timeline.at(-1)!.type, 'reminder_sent', text);
    await agent.remind(c.id, 0);
    saved = (await store.get(c.id))!;
    assert.equal(saved.state, 'needs_ops', text);
    assert.equal((await store.waitingForReply(later(), 4)).length, 0);
  }
});

test('a finished chat is not chased', async () => {
  const { agent, ndr, store } = setup('CUSTOMER_NOT_REACHABLE');
  const { conversation: c } = await agent.start('k', ndr);
  await agent.handle(c.id, 'day after tomorrow evening');
  await agent.handle(c.id, 'yes');
  const state = (await store.get(c.id))!.state;
  if (state === 'resolved') assert.equal((await store.waitingForReply(new Date(Date.now() + 60_000).toISOString(), 4)).length, 0);
});

test('console numbers cover every real chat and no test runs', async () => {
  const { agent, ndr, store } = setup('CUSTOMER_NOT_REACHABLE');
  for (let i = 0; i < 203; i++) await agent.start('k', { ...ndr, ndr_id: 'N' + i, awb: 'R' + i });
  for (let i = 0; i < 5; i++) await agent.start('k', { ...ndr, ndr_id: 'T' + i, awb: 'T' + i }, { testRun: true });
  assert.equal(metrics(await store.real()).contacted, 203);
  assert.equal(metrics(await store.recent()).contacted, 195);
});

test('the database read for metrics goes past one page of rows', async (t) => {
  const asked: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    asked.push(url);
    const rows = asked.length === 1 ? 1000 : 3;
    return json(200, Array.from({ length: rows }, () => ({ data: { testRun: false } })));
  });
  assert.equal((await new SupabaseStore('http://db', 'k').real()).length, 1003);
  assert.match(asked[0], /data->>testRun=eq\.false/);
  assert.match(asked[1], /offset=1000/);
});

test('new chats use a smaller share of the TMS limit, so replies do not queue behind them', async () => {
  const asked: number[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => { asked.push(JSON.parse(String(init!.body)).p_max); return json(200, 0); }) as typeof fetch;
  try {
    const db = new SupabaseStore('http://db', 'k');
    await db.tmsSlot('k', true);
    await db.tmsSlot('k');
  } finally { globalThis.fetch = real; }
  assert.deepEqual(asked, [20, 28]);

  const lanes: string[] = [];
  const fake = { getShipment: async () => shipment, write: async () => 'written' } as unknown as TmsClient;
  const { ndr } = setup('CUSTOMER_REFUSED');
  const agent = new Agent(new MemoryStore(), (_key, newChat) => { lanes.push(newChat ? 'new chat' : 'reply'); return fake; });
  const { conversation } = await agent.start('k', ndr);
  await agent.handle(conversation.id, 'no');
  await agent.handle(conversation.id, 'yes');
  assert.deepEqual(lanes, ['new chat', 'reply']);
});

test('a body that is not a JSON object gets 400, not 500', async () => {
  const env = { SUPABASE_URL: 'http://db', SUPABASE_SECRET_KEY: 'k', EVAL_HOOKS: '1' } as unknown as Env;
  const paths = ['/api/eval/conversations', '/api/eval/conversations/x/messages', '/api/chat/x', '/api/webhooks/tms'];
  for (const path of paths) {
    for (const body of ['null', '5', '"hi"', 'true', '[]']) {
      const res = await worker.fetch(new Request('http://app' + path, { method: 'POST', body }), env, { waitUntil() {} });
      assert.equal(res.status, 400, `${path} ${body}`);
    }
  }
});

test('the public test chat needs no password, is limited for everyone together, and ops stays locked', async (t) => {
  const used: Record<string, number> = {};
  const created: any[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    const sent = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (url.endsWith('rpc/take_tms_slot')) {
      used[sent.p_tenant] ??= 0;
      if (used[sent.p_tenant] >= sent.p_max) return json(200, 30_000);
      used[sent.p_tenant]++;
      return json(200, 0);
    }
    if (url.endsWith('rpc/try_lock')) return json(200, true);
    if (url.startsWith('http://db')) return json(200, []);
    if (url.endsWith('/v1/sandbox/ndr')) {
      created.push(sent);
      return json(200, { ...setup(sent.reason_code).ndr, awb: 'A' + created.length });
    }
    return json(200, shipment);
  });
  const env = { SUPABASE_URL: 'http://db', SUPABASE_SECRET_KEY: 'k', TMS_BASE_URL: 'http://tms', TMS_API_KEY: 'k', OPS_PASSWORD: 'secret' } as unknown as Env;
  const call = (path: string, method = 'POST') => worker.fetch(new Request('http://app' + path, { method, body: method === 'POST' ? '{"reason_code":"COD_NOT_READY","language":"ta"}' : undefined }), env, { waitUntil() {} });

  for (let i = 0; i < 3; i++) {
    const res = await call('/api/demo');
    assert.equal(res.status, 200);
    assert.deepEqual(Object.keys(await res.json() as object), ['id'], 'only the chat id goes back to the public');
  }
  assert.equal((await call('/api/demo')).status, 429);
  assert.equal(created.length, 3, 'a refused visitor creates nothing in the TMS');
  // A visitor chooses only one of the five known reasons. Language and name are fixed.
  assert.deepEqual(created[0], { reason_code: 'COD_NOT_READY', language: 'en', customer_name: 'Demo Customer' });
  for (const sent of [undefined, '{"reason_code":"ANYTHING"}', '{"reason_code":["ADDRESS_ISSUE"]}', 'not json']) {
    used['public-demo'] = 0;
    assert.equal((await worker.fetch(new Request('http://app/api/demo', { method: 'POST', body: sent }), env, { waitUntil() {} })).status, 200, String(sent));
    assert.equal(created.at(-1).reason_code, 'CUSTOMER_NOT_REACHABLE', String(sent));
  }

  for (const path of ['/api/ops/demo', '/api/ops/pull', '/api/ops/conversations/x/takeover', '/api/ops/conversations/x/message']) {
    assert.equal((await call(path)).status, 401, path);
  }
  assert.equal((await call('/api/ops/conversations', 'GET')).status, 401);
  assert.equal((await call('/ops', 'GET')).status, 401);
});

test('the console without the password shows a friendly page, and stays locked', async () => {
  const env = { OPS_PASSWORD: 'secret', ASSETS: { fetch: async () => new Response('CONSOLE PAGE') } } as unknown as Env;
  const wrong = 'Basic ' + Buffer.from('ops:wrong').toString('base64');
  for (const headers of [{}, { authorization: wrong }] as Record<string, string>[]) {
    const res = await worker.fetch(new Request('http://app/ops', { headers }), env, { waitUntil() {} });
    assert.equal(res.status, 401);
    assert.equal(res.headers.get('www-authenticate'), 'Basic realm="ops"', 'the browser still asks for the password');
    assert.match(res.headers.get('content-type')!, /text\/html/);
    const page = await res.text();
    assert.match(page, /needs a password/);
    assert.match(page, /href="\/"/);
    assert.doesNotMatch(page, /CONSOLE PAGE|secret/);
  }
  const api = await worker.fetch(new Request('http://app/api/ops/conversations'), env, { waitUntil() {} });
  assert.equal(api.status, 401);
  assert.deepEqual(await api.json(), { error: 'Login required' });
  const right = 'Basic ' + Buffer.from('ops:secret').toString('base64');
  const ok = await worker.fetch(new Request('http://app/ops', { headers: { authorization: right } }), env, { waitUntil() {} });
  assert.equal(await ok.text(), 'CONSOLE PAGE');
});

// ---------- Per-brand tone and languages (config/brands.json) ----------
// Gives the test brand 'Plum' its own settings for one test, then removes them.
async function withBrand(settings: object, run: () => Promise<void>) {
  const all = brands as unknown as Record<string, object>;
  all.Plum = settings;
  try { await run(); } finally { delete all.Plum; }
}

test('a brand with no tone or language settings behaves as before', async () => {
  const { agent, ndr } = setup('CUSTOMER_NOT_REACHABLE');
  const { conversation, messages } = await agent.start('k', ndr);
  assert.match(messages[0], /^नमस्ते Asha, /);
  assert.equal(conversation.lang, 'hi');
  assert.match((await agent.handle(conversation.id, 'நாளை'))[0], /[\u0B80-\u0BFF]/);
});

test('a brand is answered only in its allowed languages, the first one standing in', () =>
  withBrand({ languages: ['en'] }, async () => {
    const { agent, ndr, store } = setup('CUSTOMER_NOT_REACHABLE');
    const { conversation, messages } = await agent.start('k', ndr);
    assert.match(messages[0], /^Hi Asha, /);
    for (const text of ['कल शाम', 'kal shaam ko bhejo']) {
      for (const reply of await agent.handle(conversation.id, text)) assert.doesNotMatch(reply, /[\u0900-\u097F]|bhej|karein/, text);
    }
    // Opting out still works in a language the brand does not reply in.
    const [bye] = await agent.handle(conversation.id, 'बंद करो');
    assert.equal((await store.get(conversation.id))!.state, 'opted_out');
    assert.match(bye, /^Done\./);
  }));

test('a preferred language the brand does not allow gives way to its first language', () =>
  withBrand({ languages: ['hi', 'en'] }, async () => {
    const { agent, ndr } = setup('CUSTOMER_NOT_REACHABLE');
    ndr.customer.preferred_language = 'ta';
    assert.equal((await agent.start('k', ndr)).conversation.lang, 'hi');
  }));

test('a formal brand greets formally in all four languages', () =>
  withBrand({ tone: 'formal' }, async () => {
    for (const [lang, greeting] of [['en', 'Dear Asha,'], ['hi', 'आदरणीय Asha,'], ['hinglish', 'Aadarniya Asha,'], ['ta', 'அன்புள்ள Asha,']] as const) {
      const { agent, ndr } = setup('CUSTOMER_NOT_REACHABLE');
      ndr.customer.preferred_language = lang;
      const { messages } = await agent.start('k', ndr);
      assert.ok(messages[0].startsWith(greeting), messages[0]);
    }
  }));

test('a mistake in the brand settings falls back to the normal behaviour', () =>
  withBrand({ tone: 'shouty', languages: ['french'] }, async () => {
    const { agent, ndr } = setup('CUSTOMER_NOT_REACHABLE');
    assert.match((await agent.start('k', ndr)).messages[0], /^नमस्ते Asha, /);
  }));

// ---------- "Where is my parcel?" before a delivery day is booked ----------
const WHERE = { en: 'where is my parcel?', hi: 'मेरा पार्सल कहाँ है?', hinglish: 'mera parcel kahan hai?', ta: 'என் பார்சல் எங்கே?' } as const;
const NOT_BOOKED = { en: /not yet rescheduled/, hi: /अभी दोबारा तय नहीं हुई/, hinglish: /abhi reschedule nahi hui/, ta: /இன்னும் மறுபடி திட்டமிடப்படவில்லை/ };
const ASK_DAY = { en: /Which day and time/, hi: /किस दिन और किस समय/, hinglish: /Kis din aur kis time/, ta: /எந்த நாள், எந்த நேரம்/ };
const ASK_ADDRESS = { en: /full address/, hi: /पूरा पता भेजें/, hinglish: /poora address bhejiye/, ta: /முழு முகவரியை அனுப்புங்கள்/ };
const WHY = {
  CUSTOMER_NOT_REACHABLE: { en: /could not reach you/, hi: /संपर्क नहीं हो पाया/, hinglish: /contact nahi ho paaya/, ta: /தொடர்பு கொள்ள முடியவில்லை/ },
  ADDRESS_ISSUE: { en: /could not find the address/, hi: /पता नहीं मिला/, hinglish: /address nahi mila/, ta: /முகவரியைக் கண்டுபிடிக்க முடியவில்லை/ },
  CUSTOMER_REFUSED: { en: /was not accepted/, hi: /स्वीकार नहीं किया गया/, hinglish: /accept nahi hua/, ta: /ஏற்கப்படவில்லை/ },
  FUTURE_DELIVERY_REQUESTED: { en: /later delivery was requested/, hi: /बाद में डिलीवरी/, hinglish: /baad mein delivery/, ta: /பிறகு டெலிவரி/ },
  COD_NOT_READY: { en: /cash was not ready/, hi: /नकद तैयार नहीं था/, hinglish: /cash ready nahi tha/, ta: /பணம் தயாராக இல்லை/ },
};
const LANGS = ['en', 'hi', 'hinglish', 'ta'] as const;

test('"where is my parcel?" says not rescheduled, why, and asks what is needed, every time, in four languages', async () => {
  for (const reason of Object.keys(WHY) as Ndr['reason_code'][]) {
    for (const lang of LANGS) {
      const { agent, ndr, writes } = setup(reason);
      ndr.customer.preferred_language = lang;
      const { conversation } = await agent.start('k', ndr);
      for (let time = 1; time <= 3; time++) {
        const replies = await agent.handle(conversation.id, WHERE[lang]);
        const label = `${reason} ${lang} time ${time}: ${JSON.stringify(replies)}`;
        assert.equal(replies.length, 1, label);
        assert.match(replies[0], NOT_BOOKED[lang], label);
        assert.match(replies[0], WHY[reason][lang], label);
        // A day is no use while the address is wrong, so that one asks for the address first.
        assert.match(replies[0], (reason === 'ADDRESS_ISSUE' ? ASK_ADDRESS : ASK_DAY)[lang], label);
      }
      assert.equal(writes.length, 0);
    }
  }
});

test('"where is my parcel?" with a day proposed, booked, or being moved tells the truth', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-22T09:00:00+05:30') });
  const { agent, ndr } = setup('CUSTOMER_NOT_REACHABLE');
  ndr.customer.preferred_language = 'en';
  const { conversation } = await agent.start('k', ndr);
  const ask = async (text: string) => (await agent.handle(conversation.id, text)).join(' | ');
  await ask('tomorrow evening');
  assert.match(await ask(WHERE.en), /not yet rescheduled.*23 Dec, evening\. Is that correct\?$/);
  await ask('yes');
  for (let i = 0; i < 2; i++) assert.match(await ask(WHERE.en), /^Your delivery is booked for .*23 Dec, evening\.$/);
  await ask('day after tomorrow morning');
  assert.match(await ask(WHERE.en), /booked for .*23 Dec, evening\. Deliver on .*24 Dec, morning\. Is that correct\?$/);
});

test('a saved address or payment link is not a booked delivery, and the day can still be booked', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-22T09:00:00+05:30') });
  const saved = { address_update: ['ADDRESS_ISSUE', 'Flat 3, MG Road, near City Mall, pincode 560038'], prepaid: ['COD_NOT_READY', 'pay online'] } as const;
  for (const [type, [reason, text]] of Object.entries(saved)) {
    for (const lang of LANGS) {
      const { agent, ndr, writes } = setup(reason);
      ndr.customer.preferred_language = lang;
      const { conversation } = await agent.start('k', ndr);
      await agent.handle(conversation.id, text);
      await agent.handle(conversation.id, 'yes');
      assert.equal(writes[0]?.type, type);
      for (let i = 0; i < 2; i++) {
        const [reply] = await agent.handle(conversation.id, WHERE[lang]);
        assert.match(reply, NOT_BOOKED[lang], type);
        assert.match(reply, ASK_DAY[lang], type);
      }
      await agent.handle(conversation.id, 'tomorrow evening');
      await agent.handle(conversation.id, 'yes');
      assert.deepEqual(writes[1], { type: 'reattempt', date: '2026-12-23', slot: 'evening' });
    }
  }
});

test('common ways to ask where the parcel is are all understood', () => {
  for (const text of ['where is it', 'where is parcel', "where's the parcel", 'parcel kidhar hai', 'parcel kahan h', 'मेरा पार्सल किधर है', 'பார்சல் எப்ப வரும்', 'பார்சல் எங்க இருக்கு', 'பார்சல் எங்க'])
    assert.deepEqual(parseMessage(text).topics, ['time'], text);
  assert.deepEqual(parseMessage('where is it going').topics, ['address']);
  assert.deepEqual(parseMessage('எப்படி செலுத்த வேண்டும்').topics, ['amount']);
  assert.notDeepEqual(parseMessage('பார்சல் எங்களுக்கு').topics, ['time']);
});

test('a numeric date is not saved as a house address, and the named month counts', () => {
  const today = '2026-12-25';
  const cases: [string, string | undefined, string | undefined][] = [
    ['26, evening', undefined, 'evening'], ['deliver on 26, evening please', undefined, 'evening'],
    ['26/12 evening', '2026-12-26', 'evening'], ['26/12/2026', '2026-12-26', undefined], ['26/12, शाम', '2026-12-26', 'evening'], ['26/12 மாலை', '2026-12-26', 'evening'],
    ['26 jan evening', '2027-01-26', 'evening'], ['26th january', '2027-01-26', undefined], ['26 dec evening', '2026-12-26', 'evening'], ['2 jan', '2027-01-02', undefined],
  ];
  for (const [text, date, slot] of cases) {
    const u = parseMessage(text, today);
    assert.deepEqual([u.intent, u.date, u.slot], ['schedule', date, slot], text);
  }
  for (const [text, line1] of [['10, MG Road', '10, MG Road'], ['12/4 Gandhi Street', '12/4 Gandhi Street'], ['26, Morning Star Apartments', '26, Morning Star Apartments'], ['24/7 Main Road, 560001', '24/7 Main Road']])
    assert.equal(parseMessage(text, today).line1, line1, text);
});

test('a discount question during a confirmation repeats what "yes" will do', async () => {
  const { agent, ndr, writes } = setup('CUSTOMER_NOT_REACHABLE');
  ndr.customer.preferred_language = 'en';
  const { conversation } = await agent.start('k', ndr);
  await agent.handle(conversation.id, 'cancel my order');
  const [reply] = await agent.handle(conversation.id, 'give me a discount');
  assert.match(reply, /cannot offer discounts or refunds.*Shall I cancel it\?$/);
  assert.equal(writes.length, 0);
});

test('a finished message is not reported as failed when only releasing the lock fails', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: string) => (url.includes('try_lock') ? json(200, true) : json(500, {})));
  const db = new SupabaseStore('http://db', 'k');
  assert.equal(await db.lock('c1', async () => 'saved'), 'saved');
  await assert.rejects(db.lock('c1', async () => { throw new Error('real problem'); }), /real problem/);
});

test('one delivery that cannot be started does not stop the timer from contacting the others', async () => {
  const { agent, ndr } = setup('CUSTOMER_NOT_REACHABLE');
  const data = ['BAD', 'A1', 'A2'].map((awb, i) => ({ ...ndr, awb, ndr_id: 'N' + awb, attempted_at: new Date(Date.now() - (9 - i) * 60_000).toISOString() }));
  const started: string[] = [];
  const picky = { start: async (key: string, n: Ndr) => { if (n.awb === 'BAD') throw new Error('TMS 404'); started.push(n.awb); return agent.start(key, n); } } as unknown as Agent;
  const tms = { listNdrPage: async () => ({ data, next_page: null, total: 3, per_page: 50 }) } as unknown as TmsClient;
  assert.equal(await pollNewNdrs({ store: new MemoryStore(), agent: picky, tmsFor: () => tms }, 'k'), 2);
  assert.deepEqual(started, ['A1', 'A2']);
});

test('changing the address or payment after booking does not forget the booked day', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-22T09:00:00+05:30') });
  const booked = { en: /booked for .*23 Dec, evening/, hi: /23 .*शाम के लिए तय है/, hinglish: /23 Dec, shaam ke liye book hai/, ta: /23.*மாலை அன்று பதிவாகியுள்ளது/ };
  for (const change of ['Flat 3, MG Road, near City Mall, pincode 560038', 'pay online']) {
    for (const lang of LANGS) {
      const { agent, ndr, writes } = setup('CUSTOMER_NOT_REACHABLE');
      ndr.customer.preferred_language = lang;
      const { conversation } = await agent.start('k', ndr);
      for (const text of ['tomorrow evening', 'yes', change, 'yes']) await agent.handle(conversation.id, text);
      assert.equal(writes.length, 2);
      for (let i = 0; i < 2; i++) {
        const [reply] = await agent.handle(conversation.id, WHERE[lang]);
        assert.match(reply, booked[lang]);
        assert.doesNotMatch(reply, NOT_BOOKED[lang]);
        assert.doesNotMatch(reply, ASK_DAY[lang]);
      }
    }
  }
});

// ---------- Everyday wordings the rules must handle even when the AI model is down ----------
test('every clear way of saying STOP opts out without the AI model', async () => {
  for (const text of ['please stop', 'STOP please', 'stop it', 'stop messages', 'stop the messages', 'dont message me', 'don’t text me', "don't send messages", 'do not send me any more messages',
    'unsubscribe me', 'msg mat bhejo', 'message mat bhejna', 'remove my number', 'do not disturb me', 'मैसेज बंद करो', 'संदेश मत भेजो', 'மெசேஜ் அனுப்பாதீங்க', 'செய்தி அனுப்பாதீர்கள்']) {
    const { agent, ndr, writes } = setup('COD_NOT_READY');
    const { conversation } = await agent.start('k', ndr);
    await agent.handle(conversation.id, text);
    assert.deepEqual(writes, [{ type: 'opt_out' }], text);
  }
  for (const text of ['stop the delivery', 'which bus stop', 'near bus stop', "don't send it today", 'message me tomorrow', "don't stop"])
    assert.notEqual(parseMessage(text).intent, 'stop', text);
});

test('refusing online payment never offers online payment or a cancel', () => {
  const today = '2026-12-22';
  for (const text of ['not online, cash only', "I can't pay online", "don't want online payment", 'online nahi, cash dunga', 'ऑनलाइन नहीं, नकद', 'ஆன்லைன் வேண்டாம்', 'cash is ready', 'cash ready hai'])
    assert.equal(parseMessage(text, today).intent, 'schedule', text);
  assert.deepEqual([parseMessage('online nahi, kal shaam ko aana', today).date, parseMessage('online nahi, kal shaam ko aana', today).slot], ['2026-12-23', 'evening']);
  for (const text of ['pay online', 'can i pay by upi', 'cash nahi hai, online pay karunga', 'no cash, I will pay online', 'ஆன்லைன்']) assert.equal(parseMessage(text, today).intent, 'prepaid', text);
  assert.notEqual(parseMessage('cash is not ready', today).intent, 'schedule');
});

test('clock times, "dec 25" and "tonight" are understood', () => {
  const today = '2026-12-22';
  const cases: [string, string | undefined, string | undefined][] = [
    ['tomorrow at 5 pm', '2026-12-23', 'evening'], ['tomorrow 10 am', '2026-12-23', 'morning'], ['tomorrow 12:30 pm', '2026-12-23', 'afternoon'], ['tomorrow before 12 pm', '2026-12-23', 'morning'],
    ['kal 5 baje', '2026-12-23', 'evening'], ['kal 11 baje', '2026-12-23', 'morning'], ['kal subah 7 baje', '2026-12-23', 'morning'], ['कल 5 बजे', '2026-12-23', 'evening'], ['நாளை 5 மணிக்கு', '2026-12-23', 'evening'],
    ['5 baje ke baad aana', undefined, 'evening'], ['நாளைக்கு சாயங்காலம்', '2026-12-23', 'evening'], ['tonight', '2026-12-22', 'evening'], ['aaj raat ko', '2026-12-22', 'evening'],
    ['dec 25 morning', '2026-12-25', 'morning'], ['december 25', '2026-12-25', undefined],
    // Outside delivery hours: ask, never guess.
    ['tomorrow 11 pm', '2026-12-23', undefined], ['tomorrow 3 am', '2026-12-23', undefined],
    ['send it again', undefined, undefined], ['dobara bhej do', undefined, undefined], ['next week', undefined, undefined],
  ];
  for (const [text, date, slot] of cases) {
    const u = parseMessage(text, today);
    assert.deepEqual([u.intent, u.date, u.slot], ['schedule', date, slot], text);
  }
});

test('casual yes, no and cancel are understood without the AI model', () => {
  for (const text of ['yes sir', 'ok sir', 'yes confirm', 'haan bhai', 'ok done', 'ok fine', 'perfect', 'go ahead', 'please confirm', 'yes it is correct', "that's right", 'yes thanks', 'bilkul', 'yess', '👍', '👍🏽', 'हाँ ठीक है', 'हाँ जी', 'சரி அனுப்புங்கள்'])
    assert.equal(parseMessage(text).intent, 'yes', text);
  for (const text of ['no thanks', 'no no', 'not correct', 'nahi ji', 'nahi yaar']) assert.equal(parseMessage(text).intent, 'no', text);
  for (const text of ['return kar do', 'wapas kar do', 'not needed', 'no longer needed', 'already bought from elsewhere', 'ab zarurat nahi', 'I did not place this order', 'maine order nahi kiya', 'ज़रूरत नहीं', 'தேவையில்லை', 'I refuse'])
    assert.equal(parseMessage(text).intent, 'rto', text);
  for (const text of ['I did not refuse', 'no need to cancel', 'yes but change the address', 'fine, cancel it']) assert.notEqual(parseMessage(text).intent, 'yes', text);
  assert.notEqual(parseMessage('I did not refuse').intent, 'rto');
  for (const text of ['call me', 'please call me back', 'mujhe call karo']) assert.deepEqual(parseMessage(text).topics, ['human'], text);
  for (const text of ['when', 'kab?']) assert.deepEqual(parseMessage(text).topics, ['time'], text);
});

test('a pincode with a space or in Hindi or Tamil digits is read, and never reaches the AI model', async () => {
  for (const text of ['560 038', 'pincode 560 038', '५६००३८', 'पिनकोड ५६००३८', '௫௬௦௦௩௮']) assert.equal(parseMessage(text).pincode, '560038', text);
  assert.equal(parseMessage('my number is 98765 43210').pincode, undefined);
  assert.equal(await sentToModel(['५६००३८', '560 038']), '');
});

test('after saving an address or a payment link, the agent asks for a day until one is booked', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-22T09:00:00+05:30') });
  for (const [reason, text] of [['ADDRESS_ISSUE', 'Flat 3, MG Road, near City Mall, pincode 560038'], ['COD_NOT_READY', 'pay online']] as const) {
    for (const lang of LANGS) {
      const { agent, ndr, writes, store } = setup(reason);
      ndr.customer.preferred_language = lang;
      const { conversation } = await agent.start('k', ndr);
      const say = async (m: string) => (await agent.handle(conversation.id, m)).join(' | ');
      await say(text);
      assert.match(await say('ok'), ASK_DAY[lang]);
      assert.equal((await store.get(conversation.id))!.state, 'resolved');
      assert.match(await say('ok'), ASK_DAY[lang], 'a plain ok does not end it without a day');
      await say('tomorrow evening');
      assert.doesNotMatch(await say('ok'), ASK_DAY[lang]);
      assert.equal(writes.length, 2);
    }
  }
  // Already booked: a later address change must not ask for the day again.
  const { agent, ndr } = setup('CUSTOMER_NOT_REACHABLE');
  ndr.customer.preferred_language = 'en';
  const { conversation } = await agent.start('k', ndr);
  for (const m of ['tomorrow evening', 'yes', 'Flat 3, MG Road, near City Mall, pincode 560038']) await agent.handle(conversation.id, m);
  assert.deepEqual(await agent.handle(conversation.id, 'yes'), ['Done. Your address is updated.']);
});

test('link checkers that send HEAD get the same status as GET, without a body', async () => {
  const env = { OPS_PASSWORD: 'secret', ASSETS: { fetch: async () => new Response('PAGE') } } as unknown as Env;
  const head = (path: string) => worker.fetch(new Request('http://app' + path, { method: 'HEAD' }), env, { waitUntil() {} });
  assert.equal((await head('/')).status, 200);
  assert.equal(await (await head('/')).text(), '');
  assert.equal((await head('/ops')).status, 401);
  assert.equal((await head('/nope')).status, 404);
});

test('an address in English letters does not change the language of the chat', () => {
  for (const lang of LANGS) assert.equal(detectLang('Flat 3, MG Road, near City Mall, pincode 560038', lang), lang);
  assert.equal(detectLang('The address is wrong. It is Flat 302, MG Road, pincode 560038', 'hi'), 'en');
  for (const text of ['12, Main Road, near the temple, 560038', 'Flat 4, 5th Main, near the park, 560038']) assert.equal(detectLang(text, 'en'), 'en', text);
  assert.equal(detectLang('main kal ghar pe hoon', 'en'), 'hinglish');
});

test('a list of Tamil dates does not end the sentence with two dots', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-25T09:00:00+05:30') });
  const { agent, ndr } = setup('COD_NOT_READY');
  ndr.customer.preferred_language = 'ta';
  const { conversation } = await agent.start('k', ndr);
  const [reply] = await agent.handle(conversation.id, 'ஆன்லைன் வேண்டாம்');
  assert.match(reply, /எந்த நாளில்/);
  assert.doesNotMatch(reply, /\.\./);
});

// ---------- Test chats while the sandbox cannot create a new delivery ----------
// The real server against a made-up TMS and a small stand-in for the database, locks included.
function demoWorld(t: any, open: Partial<Ndr & { lang: string }>[], create: () => Response | Promise<Response> = () => json(500, { error: { code: 'INTERNAL' } })) {
  const ndrs = open.map((o, i) => {
    const base = setup(o.reason_code ?? 'CUSTOMER_NOT_REACHABLE').ndr;
    return { ...base, ndr_id: 'N' + i, awb: o.awb ?? 'A' + i, customer: { name: 'Real Person', phone: '98765' + String(i).padStart(5, '0'), preferred_language: (o.lang ?? 'en') as Ndr['customer']['preferred_language'] } };
  });
  const w = {
    chats: [] as any[], optedOut: new Set<string>(), listReads: [] as number[], tmsCalls: 0, slots: 0, logs: [] as string[], listStatus: 200, dbDown: false,
    env: { SUPABASE_URL: 'http://db', SUPABASE_SECRET_KEY: 'k', TMS_BASE_URL: 'http://tms', TMS_API_KEY: 'k', OPS_PASSWORD: 'secret' } as unknown as Env,
    click: (reason_code = 'CUSTOMER_NOT_REACHABLE') => worker.fetch(new Request('http://app/api/demo', { method: 'POST', body: JSON.stringify({ reason_code }) }), w.env, { waitUntil() {} }),
    ops: (reason_code: string, language: string) => worker.fetch(new Request('http://app/api/ops/demo', {
      method: 'POST', body: JSON.stringify({ reason_code, language }), headers: { authorization: 'Basic ' + Buffer.from('ops:secret').toString('base64') },
    }), w.env, { waitUntil() {} }),
  };
  const locks = new Set<string>();
  t.mock.method(console, 'log', (line: string) => { w.logs.push(String(line)); });
  t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const sent = init?.body ? JSON.parse(String(init.body)) : undefined;
    await new Promise((r) => setTimeout(r, 1));     // lets two requests really overlap
    if (url.host === 'db') {
      if (url.pathname.endsWith('take_tms_slot')) { if (sent.p_tenant !== 'public-demo') w.slots++; return json(200, 0); }
      if (url.pathname.endsWith('try_lock')) { const free = !locks.has(sent.p_key); locks.add(sent.p_key); return json(200, free); }
      if (url.pathname.endsWith('/locks')) { locks.delete(url.searchParams.get('key')!.slice(3)); return json(200, []); }
      if (url.pathname.endsWith('/opt_outs')) return json(200, []);
      if (w.dbDown) return json(500, { message: 'db down' });
      if (init!.method === 'POST') { w.chats.push(sent); return json(201, []); }
      const awb = url.searchParams.get('awb')!;
      const wanted = awb.startsWith('in.') ? awb.slice(4, -1).split(',').map((a) => a.replaceAll('"', '')) : [awb.slice(3)];
      return json(200, w.chats.filter((c) => wanted.includes(c.awb)));
    }
    w.tmsCalls++;
    if (url.pathname === '/v1/sandbox/ndr') return create();
    if (url.pathname === '/v1/ndr') {
      const page = Number(url.searchParams.get('page'));
      w.listReads.push(page);
      return json(w.listStatus, { data: ndrs.slice((page - 1) * 50, page * 50), total: ndrs.length, per_page: 50, next_page: null });
    }
    const awb = url.pathname.split('/')[3];
    return json(200, { ...shipment, awb, opted_out: w.optedOut.has(awb) });
  });
  return w;
}
const chatOf = (w: ReturnType<typeof demoWorld>, id: string) => w.chats.find((c) => c.id === id).data;

test('a test chat opens on an unused delivery when the sandbox answers 500, times out or cannot be reached', async (t) => {
  const failures: Record<string, () => Response | Promise<Response>> = {
    'HTTP 500': () => json(500, { error: { code: 'INTERNAL' } }),
    timeout: () => Promise.reject(new DOMException('timed out', 'TimeoutError')),
    network: () => Promise.reject(new TypeError('fetch failed')),
    'not an NDR': () => json(200, { ok: true }),
  };
  for (const [name, create] of Object.entries(failures)) {
    const w = demoWorld(t, [{ reason_code: 'ADDRESS_ISSUE' }, { reason_code: 'COD_NOT_READY', lang: 'hi' }, { reason_code: 'COD_NOT_READY' }], create);
    const res = await w.click('COD_NOT_READY');
    assert.equal(res.status, 200, name);
    const c = chatOf(w, ((await res.json()) as { id: string }).id);
    assert.equal(c.ndr.awb, 'A2', `${name}: the asked reason and language come first`);
    assert.equal(c.ndr.customer.name, 'Demo Customer');
    assert.match(c.ndr.customer.phone, /^90000\d{5}$/);
    assert.match(c.messages[0].text, /^Hi Demo, /);
    assert.doesNotMatch(JSON.stringify(c), /Real Person|98765/, 'nothing of the real customer is kept');
    assert.ok(w.logs.some((l) => l.includes('demo.create_failed')) && w.logs.some((l) => l.includes('demo.fallback_used')), 'both are logged');
    assert.equal(w.slots, w.tmsCalls, 'every TMS request went through the shared rate limit');
    t.mock.restoreAll();
  }
});

test('the fallback is not used while the sandbox works', async (t) => {
  const w = demoWorld(t, [{}], () => json(200, { ...setup('COD_NOT_READY').ndr, awb: 'NEW' }));
  assert.equal(chatOf(w, ((await (await w.click()).json()) as { id: string }).id).ndr.awb, 'NEW');
  assert.deepEqual(w.listReads, []);
});

test('a delivery that already has a chat, or whose shipment opted out, is never given to a visitor', async (t) => {
  const w = demoWorld(t, [{}, {}, {}]);
  const first = ((await (await w.click()).json()) as { id: string }).id;
  const taken = chatOf(w, first).ndr.awb;
  const [out, free] = ['A0', 'A1', 'A2'].filter((a) => a !== taken);
  w.optedOut.add(out);
  const second = ((await (await w.click()).json()) as { id: string }).id;
  assert.notEqual(second, first);
  assert.equal(chatOf(w, second).ndr.awb, free);
  assert.equal(w.chats.length, 2, 'nothing is saved about the opted-out shipment');

  // The same rule when the sandbox itself hands out a delivery that has a chat.
  const { agent, ndr } = setup('CUSTOMER_NOT_REACHABLE');
  await agent.start('k', ndr);
  assert.equal(await agent.startNew('k', { ...ndr, ndr_id: 'N2' }), undefined);
});

test('two clicks at the same moment never share a chat', async (t) => {
  const w = demoWorld(t, [{}, {}]);
  const both = await Promise.all([w.click(), w.click()]);
  assert.deepEqual(both.map((r) => r.status), [200, 200]);
  const ids = await Promise.all(both.map(async (r) => ((await r.json()) as { id: string }).id));
  assert.notEqual(ids[0], ids[1]);
  assert.equal(new Set(w.chats.map((c) => c.awb)).size, 2);
  t.mock.restoreAll();

  // Only one left: one visitor gets it, the other is told, and nobody is let into the first one's chat.
  const one = demoWorld(t, [{}]);
  assert.deepEqual((await Promise.all([one.click(), one.click()])).map((r) => r.status).sort(), [200, 503]);
  assert.equal(one.chats.length, 1);
});

test('with no unused delivery left, or the list down too, the visitor is told the test system is down', async (t) => {
  const w = demoWorld(t, [{}]);
  assert.equal((await w.click()).status, 200);
  const res = await w.click();
  assert.equal(res.status, 503);
  assert.match(((await res.json()) as { error: string }).error, /test system is down/);
  assert.ok(w.logs.some((l) => l.includes('demo.none_left')));

  w.listStatus = 403;
  assert.equal((await w.click()).status, 503);
  assert.ok(w.logs.some((l) => l.includes('demo.fallback_failed')));
  // Our own database failing is not blamed on the test system.
  w.listStatus = 200; w.dbDown = true;
  assert.equal((await w.click()).status, 500);
});

test('the fallback reads at most three pages of a long list, and stops at a good match', async (t) => {
  const w = demoWorld(t, Array.from({ length: 2070 }, () => ({ reason_code: 'ADDRESS_ISSUE' as const, lang: 'hi' })));
  assert.equal((await w.click('COD_NOT_READY')).status, 200, 'another reason is better than no chat');
  assert.equal(w.listReads.length, 3);
  assert.equal(new Set(w.listReads).size, 3);
  assert.ok(w.listReads.every((p) => p >= 1 && p <= 42));
  w.listReads.length = 0;
  assert.equal((await w.ops('ADDRESS_ISSUE', 'hi')).status, 200);
  assert.deepEqual(w.listReads, [1]);
});

test('the console "Create test NDR" uses the same fallback, in the asked language', async (t) => {
  const w = demoWorld(t, [{ reason_code: 'ADDRESS_ISSUE' }, { reason_code: 'CUSTOMER_REFUSED', lang: 'hi' }]);
  const res = await w.ops('ADDRESS_ISSUE', 'ta');
  assert.equal(res.status, 200);
  const c = (await res.json()) as any;
  assert.equal(c.ndr.awb, 'A0');
  assert.equal(c.lang, 'ta');
  assert.match(c.messages[0].text, /[\u0B80-\u0BFF]/);
  assert.equal(c.apiKey, undefined, 'the TMS key is never sent to the browser');
  assert.equal((await w.ops('COD_NOT_READY', 'en')).status, 200);
  assert.equal((await w.ops('COD_NOT_READY', 'en')).status, 503);
});
