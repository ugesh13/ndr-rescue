// Understands a customer message with plain rules. Runs first: it is free, instant,
// testable, and keeps addresses on our server. The LLM only handles what this cannot.
import type { Lang, Slot, Topic, Understanding } from './types.ts';
import { addDays, todayIST } from './dates.ts';

export function detectLang(text: string, current: Lang): Lang {
  if (/[\u0B80-\u0BFF]/.test(text)) return 'ta';
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  if (/\b(hai|hain|nahi|nahin|haan|kal|parso|karo|kya|bhej|mein|mai|main|maine|aaj|chahiye|theek|toh|lunga|pe|ke|aap|aapke|aapka|kaun|kaunsi|kaunsa|ghar|pata|kitna|kitne|paisa|paise|dena|padega|badalna|badal|kab|kahan|mera|meri|hoga|hogi|subah|subha|shaam|sham|dopahar|wala)\b/i.test(fixTypos(text))) return 'hinglish';
  // "ok" or a bare pincode says nothing about language, so keep what we had.
  if (text.trim().split(/\s+/).length < 3) return current;
  return 'en';
}

// Words worth repairing when misspelled. STOP is left out on purpose: we never guess an opt-out.
const VOCAB = ['tomorrow', 'today', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'morning', 'afternoon', 'evening', 'cancel', 'address', 'delivery', 'online', 'reschedule', 'details',
  'parso', 'subah', 'shaam', 'dopahar', 'badalna',
  'परसों', 'सुबह', 'दोपहर', 'ऑनलाइन', 'तारीख', 'நாளை', 'மறுநாள்', 'காலை', 'மாலை', 'மதியம்', 'முகவரி', 'ஆன்லைன்'];
// Real words that sit one or two letters away from a word above.
const NOT_TYPOS = new Set(['money', 'month', 'moving', 'meaning', 'person', 'only', 'delivered', 'deliver', 'canal', 'नाली', 'மழை', 'நாள்', 'நாளில்', 'சாலை', 'வேலை']);

// How many single-letter slips (add, drop, change, swap neighbours) turn a into b.
export function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

// "tomorowe morning" -> "tomorrow morning". Short words allow 1 slip, long ones 2, and the first
// letter must match. If two words fit equally well we do not guess.
export function fixTypos(text: string): string {
  return text.replace(/[\p{L}\p{M}]+/gu, (word) => {
    const w = word.toLowerCase();
    if (w.length < 4 || VOCAB.includes(w) || NOT_TYPOS.has(w)) return word;
    let best = '', bestDistance = 99, tie = false;
    for (const v of VOCAB) {
      if (v[0] !== w[0]) continue;
      const distance = editDistance(w, v);
      if (distance > (v.length >= 7 ? 2 : 1)) continue;
      if (distance === bestDistance) tie = true;
      if (distance < bestDistance) { best = v; bestDistance = distance; tie = false; }
    }
    return best && !tie ? best : word;
  });
}

const has = (text: string, re: RegExp) => re.test(text);

// \b only works for Latin letters, so Hindi and Tamil words are matched without it.
const STOP = /^\s*(stop|unsubscribe|opt[\s-]?out|band karo|stop bhejna band karo|message band karo|बंद करो|रोको|நிறுத்து|நிறுத்துங்கள்)\s*[.!।]*\s*$|\b(stop (messaging|texting|sending)|do not (message|text|contact)|don't (message|text|contact)|message mat (karo|bhejo))\b|मैसेज मत|செய்தி அனுப்ப வேண்டாம்/i;
const ABUSE = /\b(idiots?|useless|stupid|worst|go to hell|wasting my time|shut up|scam|fraud|pagal|bekaar|bekar|bakwas|dimaag mat|chutiya|bc|mc)\b|बेकार|पागल|बकवास|परेशान मत|பயனற்ற|தொல்லை|முட்டாள்/i;
const DISCOUNT = /\b(discounts?|refunds?|cashback|coupon|offer do|free delivery|paise wapas|money back|compensation)\b|छूट|रिफंड|डिस्काउंट|தள்ளுபடி|பணத்தைத் திருப்பி/i;
const RTO = /\b(never ordered|didn'?t order|did not order|not ordered|cancel|don'?t want|do not want|not interested|return it|send it back|nahi chahiye|nahin chahiye|order hi nahi|wapas (le|bhej))\b|ऑर्डर नहीं|रद्द|नहीं चाहिए|वापस ले|ஆர்டர் செய்யவில்லை|ரத்து|வேண்டாம்|திருப்பி/i;
const PREPAID = /\b(online|upi|prepaid|gpay|google pay|phonepe|paytm|payment link|pay now|by card)\b|ऑनलाइन|ஆன்லைனில்|ஆன்லைன்/i;
const OFFTOPIC = /\b(cricket|match|score|weather|recommend|movie|song|joke)\b|मैच|मौसम|மேட்ச்|வானிலை/i;
// Questions about the parcel. Only clear wordings are listed; anything else goes to the AI model.
const QUESTIONS: [Topic, RegExp][] = [
  ['address', /\bwhere (will|would|do|are) (you|u)\b.*\b(deliver|send|drop|bring)|\b(which|what) (is )?(the |my )?(delivery )?address\b|\baddress (kya|kaunsa)\b|\bkis (address|pate)\b|\bkahan (deliver|bhej)|पता क्या|किस पते|कहाँ (डिलीवर|भेज)|எந்த முகவரி|எங்கே (டெலிவரி|அனுப்ப)/i],
  ['sender', /\bwho (are|is) (you|this)\b|\b(which|what) (platform|company|courier)\b|\bthrough (which|what)\b|\baap kaun\b|\bkaun ho\b|\bkis (company|platform)\b|आप कौन|किस (कंपनी|प्लेटफ़ॉर्म)|நீங்கள் யார்|எந்த (நிறுவனம்|தளம்)/i],
  ['amount', /\bhow much\b|\bwhat('s| is) the (amount|price)\b|\bdid i pay\b|\bpayment status\b|\bkitn[ae]\b|कितन|எவ்வளவு/i],
  ['items', /\bwhat('s| is) (in|inside)\b|\bwhat did i order\b|\b(which|what) (item|product)\b|\bkya (order kiya|mangaya|hai isme)\b|क्या (ऑर्डर|मंगाया)|सामान|पार्सल में क्या|என்ன (பொருள்|ஆர்டர்)/i],
  ['tracking', /\btracking\b|\bawb\b|\border (id|number)\b|ट्रैकिंग|டிராக்கிங்/i],
  ['time', /\bwhen (will|is|are)\b|\bwhat (time|date|day)\b|\bdelivery (date|status)\b|\bstatus\b|\bwhere('s| is) my\b|\bkab (aayega|ayega|milega|hogi|aaoge)\b|\bkahan (hai|pahuncha)\b|कब|कहाँ है|कहां है|எப்போது|எங்கே/i],
  ['summary', /\bdetails?\b|विवरण|जानकारी|डिटेल|விவரம்|விவரங்கள்/i],
];
const RESCHEDULE = /\bre-?schedul|\b(change|postpone|shift|move)\b[^.?!]*\b(date|day|time|slot|delivery)\b|\b(date|day|time|slot|delivery)\b[^.?!]*\b(change|badal\w*)|\b(another|different) (date|day|time)\b|(तारीख|दिन|समय|डेट|टाइम|डिलीवरी)[^।?]*बदल|(தேதி|நேரத்தை|நேரம்|நாள்|நாளை)[^.?]*மாற்ற/i;
const CHANGE_ADDRESS = /\b(change|update|wrong|new|different)\b[^.?!]*\baddress\b|\baddress\b[^.?!]*\b(change|badal\w*|galat|wrong)|पता[^।?]*(बदल|गलत)|முகவரி[^.?]*(மாற்ற|தவறு)/i;
const GREETING = /^\s*(hi+|hello+|hey|hai|namaste|namaskar|good (morning|afternoon|evening)|(i )?(need|want) (a |some )?help|help( me)?|madad|नमस्ते|मदद|வணக்கம்|உதவி)[\s,.!?।]*(sir|madam|ji|chahiye)?[\s,.!?।]*$/i;
const YES = /^\s*(yes|yeah|yep|y|ok|okay|sure|correct|confirm(ed)?|right|haan|han|ha|ji|sahi|theek|thik|हाँ|हां|जी|सही|ठीक|ஆம்|சரி|ஆமாம்)([\s,.!।]+(yes|correct|please|that'?s right|sahi|hai|theek|ji|है|सही|சரி))*[\s.!।]*$/i;
const NO = /^\s*(no|nope|wrong|incorrect|nahi|nahin|galat|नहीं|गलत|இல்லை|தவறு)([\s,.!।]+(wrong|hai|है))*[\s.!।]*$/i;

export function parseDate(text: string, today = todayIST()): string | undefined {
  const t = text.toLowerCase();
  if (has(t, /day after( tomorrow)?|\bparson?\b|परसों|நாளை மறுநாள்|நாளான்னைக்கு/)) return addDays(today, 2);
  if (has(t, /\btomorrow\b|\btm+r+w?\b|\btom+\b|\b2mo?r+o?w?\b|\bkal\b|कल|நாளை/)) return addDays(today, 1);
  if (has(t, /\btoday\b|\baaj\b|आज|இன்று|இன்னைக்கு/)) return today;
  const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const day = weekdays.findIndex((d) => t.includes(d));
  if (day >= 0) {
    const ahead = (day - new Date(today + 'T00:00:00Z').getUTCDay() + 7) % 7;
    return addDays(today, ahead);
  }
  // "24th", "24 Dec", "24 tarikh". "2nd floor" or "5th cross" is an address, not a date.
  const m = t.match(/(?<![\d/])(\d{1,2})(?:st|nd|rd|th)\b(?!\s*(?:floor|main|cross|stage|phase|block|sector|lane|street))|(?<![\d/])(\d{1,2})\s*(?=dec|jan|tarikh|tareekh|तारीख|தேதி)/);
  if (m) {
    const wanted = Number(m[1] ?? m[2]);
    for (let n = 0; n <= 40; n++) if (Number(addDays(today, n).slice(8)) === wanted) return addDays(today, n);
  }
  return undefined;
}

export function parseSlot(text: string): Slot | undefined {
  const t = text.toLowerCase();
  if (has(t, /morning|\bmrng\b|\bsuba?ha?\b|सुबह|காலை/)) return 'morning';
  if (has(t, /afternoon|noon|\bdopahar\b|\bdopehar\b|दोपहर|மதியம்/)) return 'afternoon';
  if (has(t, /evening|\bevng?\b|night|\bshaam\b|\bsham\b|शाम|மாலை/)) return 'evening';
  return undefined;
}

const PIN_WORD = '(?:pin\\s*code|pincode|pin|पिनकोड|பின்கோடு)';
const LANDMARK_AFTER = /(?:\bnear|\blandmark|\bopposite|\bopp\.?|\bbehind|\bnext to)\s*[:\-]?\s*([^,.।]+)/i;
const LANDMARK_BEFORE = /,\s*([^,.।]+?)\s*(?:के पास|के सामने|\bke paas\b|\bke pass\b|\bke saamne\b|அருகில்|பக்கத்தில்)/i;

export function parseAddress(text: string): Pick<Understanding, 'line1' | 'landmark' | 'pincode' | 'badPincode'> {
  const out: Pick<Understanding, 'line1' | 'landmark' | 'pincode' | 'badPincode'> = {};
  const pin = text.match(/(?<!\d)\d{6}(?!\d)/);
  if (pin) out.pincode = pin[0];
  else {
    const bad = text.match(new RegExp(PIN_WORD + '\\s*(?:is|hai|:)?\\s*(\\d{3,8})', 'i'));
    if (bad) out.badPincode = bad[1];
  }
  const landmark = text.match(LANDMARK_AFTER) ?? text.match(LANDMARK_BEFORE);
  if (landmark) out.landmark = landmark[1].replace(/\d{6}/, '').trim() || undefined;

  // Line 1 = the text with the intro sentence, landmark and pincode cut off.
  const start = text.search(/\b(flat|house|plot|door|shop|h\.?no|no\.)\s*[-#:]?\s*\d+|\b[A-Z]-\d+\b|(?<!\d)\d{1,4}[,/]|(?<!\d)\d{1,4}\s+(?:[a-z.]+\s+){0,3}(?:road|rd|street|nagar|colony|lane|marg)\b/i);
  if (start >= 0) {
    let rest = text.slice(start);
    const cut = rest.search(new RegExp('\\bnear\\b|\\blandmark\\b|\\bopposite\\b|\\bbehind\\b|\\bnext to\\b|' + PIN_WORD + '|(?<!\\d)\\d{6}(?!\\d)', 'i'));
    if (cut > 0) rest = rest.slice(0, cut);
    if (out.landmark && rest.includes(out.landmark)) rest = rest.slice(0, rest.indexOf(out.landmark));
    rest = rest.replace(/[\s,.;।-]+$/, '').trim();
    if (rest.length >= 6) out.line1 = rest;
  }
  return out;
}

export function parseMessage(text: string, today = todayIST()): Understanding {
  // Order matters: safety first, then the things that change the shipment.
  if (has(text, STOP)) return { intent: 'stop' };
  if (has(text, ABUSE)) return { intent: 'abuse' };
  if (has(text, DISCOUNT)) return { intent: 'discount' };

  // Addresses are read exactly as typed; typo repair would damage street names.
  const address = parseAddress(text);
  if (address.line1 || address.pincode || address.badPincode) return { intent: 'address', ...address };
  text = fixTypos(text);
  if (has(text, CHANGE_ADDRESS)) return { intent: 'change_address' };
  if (has(text, RTO)) return { intent: 'rto' };
  if (has(text, RESCHEDULE)) return { intent: 'schedule', date: parseDate(text, today), slot: parseSlot(text) };
  const topic = QUESTIONS.find(([, re]) => re.test(text))?.[0];
  if (topic) return { intent: 'question', topic };
  if (has(text, PREPAID)) return { intent: 'prepaid' };
  if (has(text, GREETING)) return { intent: 'greeting' };

  const date = parseDate(text, today);
  const slot = parseSlot(text);
  if (has(text, OFFTOPIC) && !slot) return { intent: 'offtopic' };
  if (date || slot) return { intent: 'schedule', date, slot };
  if (has(text, YES)) return { intent: 'yes' };
  if (has(text, NO)) return { intent: 'no' };
  return { intent: 'unclear', ...(address.landmark ? { landmark: address.landmark } : {}) };
}
