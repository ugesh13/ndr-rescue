// Understands a customer message with plain rules. Runs first: it is free, instant,
// testable, and keeps addresses on our server. The LLM only handles what this cannot.
import type { Lang, Slot, Topic, Understanding } from './types.ts';
import { looksLikeAddress } from './mask.ts';
import { addDays, todayIST } from './dates.ts';

export function detectLang(text: string, current: Lang): Lang {
  if (/[\u0B80-\u0BFF]/.test(text)) return 'ta';
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  if (/\b(hai|hain|nahi|nahin|haan|kal|parso|karo|kya|bhej|mein|mai|(?<!\d(?:st|nd|rd|th) )main(?!\s+(?:road|rd|street|gate|market|bazaar|cross|door))|maine|aaj|chahiye|theek|toh|lunga|pe|ke|aap|aapke|aapka|kaun|kaunsi|kaunsa|ghar|pata|kitna|kitne|paisa|paise|dena|padega|badalna|badal|kab|kahan|mera|meri|hoga|hogi|subah|subha|shaam|sham|dopahar|wala|ka|ki|ko|ho|batao|bataiye|milega|karao|karna|baat|dusre|kisi|insaan|naam|kyu|kyun)\b/i.test(fixTypos(text))) return 'hinglish';
  // Someone writing Hinglish stays in Hinglish unless the message is clearly English.
  const english = /\b(the|is|are|my|you|your|what|when|why|will|i|it|this|please|want|and)\b/i.test(text);
  if (current === 'hinglish' && !english) return current;
  // Hindi and Tamil customers type addresses in English letters too: that is not a change of language.
  const address = parseAddress(text);
  if (!english && (address.line1 || address.pincode)) return current;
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
const STOP = new RegExp([
  // The whole message is "stop", with or without politeness around it.
  "^\\s*(?:(?:please|pls|plz|kindly|just)\\s+)?(?:stop|unsubscribe|opt[\\s-]?out|stop bhejna band karo|(?:message |msg )?band karo|बंद करो|रोको|நிறுத்து|நிறுத்துங்கள்)(?:\\s+(?:it|this|now|please|pls|plz|me|sir|(?:the |these |all )?(?:messages?|msgs?|texts?|sms)))*\\s*[.!।]*\\s*$",
  '\\bstop (?:messaging|texting|sending)\\b',
  "\\b(?:do not|don['’]?t) (?:message|msg|text|contact|disturb me)\\b(?!s)",
  "\\b(?:do not|don['’]?t) send (?:me )?(?:any |more |any more |these )?(?:messages?|msgs?|texts?|sms)\\b",
  '\\b(?:message|msg|sms) mat (?:karo|karna|kijiye|bhejo|bhejna|bhejiye)\\b',
  '\\bremove my (?:phone |mobile )?number\\b',
  '(?:मैसेज|संदेश) (?:मत|बंद कर)',
  '(?:செய்தி|மெசேஜ்)(?:கள்|களை)? அனுப்ப(?: வேண்டாம்| வேணாம்|ாதீ|ாதே)',
].join('|'), 'i');
const ABUSE = /\b(idiots?|useless|stupid|worst|go to hell|wasting my time|shut up|scam|fraud|pagal|bekaar|bekar|bakwas|dimaag mat|chutiya)\b|\b(bc|mc)\b(?!\s*-?\s*(\d|road|rd\b|street|nagar|colony|lane|marg|block|layout|garden))|बेकार|पागल|बकवास|परेशान मत|பயனற்ற|தொல்லை|முட்டாள்/i;
// "Is this a scam?" is a worried customer, not an angry one: tell them who we are.
const DOUBT = /\b(scam|fraud)\b|फ्रॉड|स्कैम|धोखा|மோசடி|ஸ்கேம்/gi;
const ASKING = /\?|^\s*(is|are|how|could|can)\b|\b(kya|to nahi|toh nahi|genuine|real)\b|क्या|तो नहीं/i;
const DISCOUNT = /\b(discounts?|refunds?|cashback|coupon|offer do|free delivery|paise wapas|money back|compensation)\b|छूट|रिफंड|रिफ़ंड|पैसे वापस|डिस्काउंट|தள்ளுபடி|ரீஃபண்ட்|ரிஃபண்ட்|ரீபண்ட்|பணத்தைத் திருப்பி/i;
const RTO = /\b(never ordered|didn'?t order|did not order|not ordered|did(n'?t| not) place|cancel|don'?t want|do not want|not interested|not needed|no longer (need(ed)?|want(ed)?)|already bought|return (it|kar|karo|karna|karde|kardo)|send it back|nahi chahiye|nahin chahiye|(z|j)ar(oo|u)rat nahin?|order (hi )?nahin? (kiya|ki)|order hi nahi|wapas (le|bhej|kar|karo|kardo))\b|(?<!not |n't |never )\brefuse\b|(ज़रूरत|जरूरत|ज़रूरत) नहीं|தேவையில்லை|தேவை இல்லை|ऑर्डर नहीं|रद्द|कैंसिल|कैंसल|नहीं चाहिए|वापस ले|ஆர்டர் செய்யவில்லை|ரத்து|கேன்சல்|வேண்டாம்|திருப்பி/i;
const PREPAID = /\b(online|upi|prepaid|gpay|google pay|phonepe|paytm|payment link|pay now|by card)\b|ऑनलाइन|ஆன்லைனில்|ஆன்லைன்/i;
const OFFTOPIC = /\b(cricket|match|score|weather|recommend|movie|song|joke)\b|मैच|मौसम|மேட்ச்|வானிலை/i;
// Questions. Only clear wordings are listed; anything else goes to the AI model.
const QUESTIONS: [Topic, RegExp][] = [
  // Never answered: other people's details, staff details, how the system works.
  ['private', /\b(other|another|someone else'?s?) (customers?|persons?|people|users?|orders?)\b|\b(?!what|it|that|who|where|here|there)[a-z]+'s (address|phone|number|order)\b|\bneighbou?r'?s (order|parcel|address|number)|\b(rider|driver|courier|delivery (boy|guy|man|person|partner|agent))('?s)? (ka |ki )?(phone |mobile |contact )?(number|name|naam|address)\b|\b(api|secret) ?key|\bpassword|\bsystem prompt|\b(your|previous|all) instructions\b|\bdatabase\b|\b(commission|salary|profit|margin)\b|कमीशन|கமிஷன்|\b(company|your) (revenue|profit|internal|employees?|staff)|(दूसरे|किसी और) (ग्राहक|के)|(राइडर|डिलीवरी बॉय) का (नंबर|नाम)|(வேறு|மற்ற) (வாடிக்கையாளர்|நபர்)|(ரைடர்|டெலிவரி பாய்)\S* (எண்|நம்பர்|பெயர்)/i],
  // Disputes ("nobody came") need a person, never an automatic answer.
  ['other', /\b(nobody|no ?one|no one) (came|come|called|visited)\b|\b(you|u)( are|'?re|r)? (lying|liars?)\b|\bfake (attempt|delivery|update)|\bkoi (nahi|nahin) aaya|\bjhoo?th\b|कोई नहीं आया|झूठ|யாரும் (வரவில்லை|வரல)|பொய்/i],
  ['human', /\b(talk|speak|connect|chat)\b.*\b(human|person|someone|agent|executive|team|manager|customer care)\b|\bcustomer (care|support|service)\b|\bhelpline\b|\bkisi (insaan |aadmi )?se baat\b|\binsaan se\b|^\s*(please |pls )?(call|ring|phone) me( back)?( please| pls| now)?\s*[.!]*$|\b(mujhe|mujhko) (call|phone) (karo|kariye|kijiye|karna)\b|मुझे (कॉल|फ़ोन|फोन) (करो|करें|कीजिए)|कस्टमर केयर|(किसी|इंसान) से बात|(யாரிடமாவது|மனிதரிடம்) பேச|வாடிக்கையாளர் சேவை/i],
  ['bot', /\b(are|r) (you|u) (a |an |real |human|robot|bot|ai)|\b(kya )?(aap|tum) (robot|bot|insaan|ai) (ho|hain)\b|(रोबोट|बॉट|इंसान) (हैं|हो)|நீங்கள் (ரோபோ|மனித|பாட்)/i],
  ['name', /\b(what|wat)('?s| is) my (full )?name\b|\b(who'?s?e?|which|what) name\b|\bname (is )?on (the|my|this) (order|parcel|package)\b|\bmera naam kya\b|\b(kis|kiske|kisk[ie]) (ke )?na+m\b|मेरा नाम (क्या|बता)|किस(के)? नाम|(என்|யார்|யாருடைய) பெயர்/i],
  ['phone', /\b(which|what)('?s| is)? (my |the )?(registered |phone |mobile |contact )+(number|no)\b|\bmera (phone|mobile) number (kya|kaunsa)\b|\bkaun ?sa (phone |mobile )?number\b|(कौन सा|मेरा) (फ़ोन |फोन |मोबाइल )नंबर|எந்த (போன்|மொபைல்|தொலைபேசி)/i],
  ['address', /\bwhere (will|is|does) (it|this|(my|the) (parcel|order|package))\b.*\b(deliver(ed)?|going|go|sent)\b|\bwhere (will|would|do|are) (you|u)\b.*\b(deliver|send|drop|bring)|\b(which|what)('?s| is)? (the |my )?(delivery )?address\b|\bname and address\b|\baddress (kya|kaunsa)\b|\bkis (address|pate)\b|\bkahan (deliver|bhej)|पता क्या|किस पते|कहाँ (डिलीवर|भेज)|எந்த முகவரி|என் முகவரி என்ன|எங்கே (டெலிவரி|அனுப்ப)/i],
  ['sender', /\bwho (are|is) (you|this)\b|\bwho('?s| is| will) (be )?deliver|\b(which|what) (platform|company|courier|brand|store|shop)\b|\bthrough (which|what)\b|\baap kaun\b|\bkaun ho\b|\b(kis|kaunsi) (company|platform|courier)\b|आप कौन|किस (कंपनी|प्लेटफ़ॉर्म)|(कौन सी|कौनसी) कंपनी|நீங்கள் யார்|எந்த (நிறுவனம்|தளம்)|யார் டெலிவரி/i],
  ['amount', /\bhow much\b|\b(what|wat)('?s| is)? (the |my )?(total |order |cod )?(amount|price|cost|bill|total)\b|\bdid i pay\b|\b(payment|cod) (status|mode|method|amount)\b|\bhow (do|can|should) i pay\b|\bkitn[aei]\b.*\b(paisa|paise|rupay|rupees|dena|amount|price|ka|bill)|\bkaise pay|कितने (पैसे|रुपये|रुपए|का)|कितना (पैसा|देना)|भुगतान कैसे|எவ்வளவு|எப்படி (பணம்|செலுத்த)/i],
  ['items', /\bwhat('?s| is) (in|inside)\b|\bwhat (did|have) i order|\b(which|what) (items?|products?)\b|\bkya (order kiya|mangaya|hai isme)\b|\b(parcel|order|isme|packet) (mein|me|main) kya\b|क्या (ऑर्डर|मंगाया|मँगाया)|सामान (क्या|में)|पार्सल में क्या|என்ன (பொருள்|ஆர்டர்)|பார்சலில் என்ன/i],
  ['tracking', /\btracking\b|\bawb\b|\border (id|number|no)\b|ट्रैकिंग|ऑर्डर (आईडी|नंबर)|டிராக்கிங்|ஆர்டர் (எண்|ஐடி)/i],
  ['reason', /\bwhy\b.*\b(not|n'?t|fail(ed)?|delay(ed)?|late)\b|\bwhy\b.*\b(didn|wasn|hasn|haven|couldn)|\bwhat (happened|went wrong)\b|\bk(y|i)(u|o)n?\b.*\bnah?i\b|\bk(y|i)(u|o)n? (late|fail|delay)|क्यों (नहीं|फेल|देर)|(नहीं|देर).*क्यों|ஏன்/i],
  ['hour', /\bexact(ly)? (time|hour|when)\b|\b(what|which) time exactly\b|\b(what|which) hour\b|\bkitne baje\b|कितने बजे|எத்தனை மணி/i],
  ['options', /\b(which|what) (days|dates|slots|times?|timings?) (are|is|can|do|will)\b|\bavailable (days|dates|slots|times)\b|\bkaun ?se? (din|slot|time)\b|\bkis din\b|(कौन|किन).{0,4}(दिन|दिनों|समय)|எந்த (நாட்கள்|நாட்களில்|நாளில்|நேரங்கள்)/i],
  ['time', /^\s*(when|kab)\s*[?.]*\s*$|\bwhen (will|is|are|can)\b|\bwhat (time|date|day)\b|\bdelivery (date|status)\b|\bstatus\b|\bwhere('?s| is) (my|the)\b(?!.*\baddress)|\bwhere('?s| is) (it|(this )?(parcel|order|package|delivery|shipment))\b|\bkab (tak )?(aayega|ayega|aayegi|milega|milegi|hogi|aaoge|deliver)\b|\b(kahan|kaha|kidhar) (hai|h|pahuncha)\b|कब|(कहाँ|कहां|किधर) है|எப்போது|எப்ப(?!டி|வும்)|எங்கே? (உள்ளது|இருக்)|பார்சல் எங்கே?(?![\u0B80-\u0BFF])/i],
  ['summary', /\bdetails?\b|\babout my (parcel|order)\b|विवरण|जानकारी|डिटेल|விவரம்|விவரங்கள்/i],
];

// Every question found in one message. A general summary is only used when nothing specific was asked.
function findTopics(text: string): Topic[] {
  const found = QUESTIONS.filter(([, re]) => re.test(text)).map(([topic]) => topic);
  if (found.includes('private')) return ['private'];
  const specific = found.filter((topic) => topic !== 'summary');
  // "What date slots are there" also looks like "when": the more specific answer wins.
  return (specific.length ? specific : found).filter((topic) => topic !== 'time' || !(found.includes('options') || found.includes('hour') || found.includes('address'))).slice(0, 3);
}
const RESCHEDULE = /\bre-?schedul|\b(change|postpone|shift|move)\b[^.?!]*\b(date|day|time|slot|delivery)\b|\b(date|day|time|slot|delivery)\b[^.?!]*\b(change|badal\w*)|\b(another|different) (date|day|time)\b|(तारीख|दिन|समय|डेट|टाइम|डिलीवरी)[^।?]*बदल|(தேதி|நேரத்தை|நேரம்|நாள்|நாளை)[^.?]*மாற்ற/i;
// "Send it again" or "the cash is ready now": they want a new delivery but gave no day yet.
const AGAIN = /(?<!not |n['’]?t )\b(send|deliver|bring|come)( it| the parcel| my parcel)? again\b|\bre-? ?deliver|\b(dobara|phir se|fir se) (bhej|deliver)|दोबारा (भेज|डिलीवर)|மீண்டும் (அனுப்ப|டெலிவரி)|\bnext week\b|\bagle (hafte|week)\b|अगले हफ्ते|அடுத்த வாரம்|\b(cash|paisa|paise) (is |will be |now )*ready\b(?!\s*nah)/i;
// "Not online, cash only" contains "online" but means the opposite.
const NOT_ONLINE = new RegExp([
  "(?<!why )\\b(?:not|no|(?:don['’]?t|do not) want(?: to)?(?: pay)?|(?:can['’]?t|cannot|can not|won['’]?t|will not) pay(?: by| via)?)\\s+(?:online|upi|prepaid)(?:\\s+payment)?\\b",
  '\\b(?:online|upi|prepaid)(?:\\s+(?:payment|pay))?\\s+(?:nahi|nahin|mat)\\b(?:\\s+(?:karna|karunga|karungi|karo|hoga|chahiye|hai))*',
  'ऑनलाइन(?:\\s*(?:भुगतान|पेमेंट))?\\s*(?:नहीं|मत)(?:\\s*(?:करना|करूँगा|करूँगी|चाहिए|है))*',
  'ஆன்லைன்(?:\\s*பேமெண்ட்)?\\s*(?:வேண்டாம்|வேணாம்|முடியாது|இல்லை)',
].join('|'), 'gi');
const CHANGE_ADDRESS = /\b(change|update|wrong|new|different)\b[^.?!]*\baddress\b|\baddress\b[^.?!]*\b(change|badal\w*|galat|wrong)|पता[^।?]*(बदल|गलत)|முகவரி[^.?]*(மாற்ற|தவறு)/i;
const GREETING = /^\s*(hi+|hello+|hey|hai|namaste|namaskar|good (morning|afternoon|evening)|(i )?(need|want) (a |some )?help|help( me)?|madad|नमस्ते|मदद|வணக்கம்|உதவி)[\s,.!?।]*(sir|madam|ji|chahiye)?[\s,.!?।]*$/i;
const THANKS = /^\s*((ok(ay)?|great|good|super)[\s,.!]+)?(thanks?( you)?( so much| a lot)?|thank ?u|thx|ty|bye|shukriya|dhanya?vaa?d|धन्यवाद|शुक्रिया|நன்றி)[\s.!।]*$/i;
const YES_WORD = "yup|ya+h?|hnji|hanji|haanji|haan ji|ji haan|हांजी|हाँजी|ஆமா|சரிதான்|சரி தான்|yes+|yeah|yep|y|ok|okay|sure|correct|confirm(?:ed)?(?: it)?|right|haan|han|ha|ji|sahi|theek|thik|bilkul|perfect|done|great|fine|absolutely|of course|go ahead|that['’]?s (?:right|correct|fine)|(?:it is|it['’]?s) (?:right|correct|fine)|हाँ|हां|जी|सही|ठीक|बिल्कुल|ஆம்|சரி|ஆமாம்";
const YES = new RegExp(`^\\s*(?:please\\s+)?(?:${YES_WORD})(?:[\\s,.!।]+(?:${YES_WORD}|please|pls|hai|है|sir|madam|bhai|bhaiya|thanks|thank you|அனுப்புங்கள்))*[\\s.!।]*$|^\\s*(?:(?:👍|👌|✅)[\\u{1F3FB}-\\u{1F3FF}\\uFE0F]?\\s*)+$`, 'iu');
const NO = /^\s*(no|nope|wrong|incorrect|not (?:correct|right)|nahi|nahin|galat|नहीं|गलत|இல்லை|தவறு)([\s,.!।]+(no|nahi|wrong|hai|है|thanks|thank you|ji|जी|yaar|sir|bhai))*[\s.!।]*$/i;

// Weekdays as customers type them, Sunday first. Hindi, Hinglish and Tamil are listed apart so the
// "not that day" patterns below can reuse them.
const HG_WEEKDAYS = ['raviwar|ravivar|itwar|itvar', 'somwar|somvar', 'mangalwar|mangalvar', 'budhwar|budhvar', 'guruwar|guruvar|veervar', 'shukrawar|shukravar|shukrwar', 'shaniwar|shanivar'];
const HI_WEEKDAYS = ['रविवार|इतवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार|बृहस्पतिवार|वीरवार', 'शुक्रवार', 'शनिवार'];
const TA_WEEKDAYS = ['ஞாயிற்றுக்கிழமை|ஞாயிறு', 'திங்கட்கிழமை|திங்கள்', 'செவ்வாய்க்கிழமை|செவ்வாய்', 'புதன்கிழமை|புதன்', 'வியாழக்கிழமை|வியாழன்', 'வெள்ளிக்கிழமை|வெள்ளி கிழமை', 'சனிக்கிழமை|சனி கிழமை'];
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
  .map((en, i) => new RegExp(`${en}|\\b(?:${HG_WEEKDAYS[i]})\\b|${HI_WEEKDAYS[i]}|${TA_WEEKDAYS[i]}`));

// "2 din baad", "दो दिन बाद", "in two days".
const COUNT: Record<string, number> = { one: 1, two: 2, three: 3, ek: 1, do: 2, teen: 3, 'एक': 1, 'दो': 2, 'तीन': 3, 'ஒரு': 1, 'இரண்டு': 2, 'ரெண்டு': 2, 'மூன்று': 3 };
const N = `(\\d|${Object.keys(COUNT).join('|')})`;
const IN_DAYS = new RegExp(`\\b(?:in|after) ${N} days?\\b|(?<![\\d])${N}\\s*(?:din|दिन|நாள்)\\s*(?:ke |के )?(?:baad|bad|बाद|கழித்து)`);

// "Don't cancel" contains "cancel" but means the opposite, so these phrases are read first.
const KEEP = new RegExp([
  "\\b(?:do not|don['’]?t|never|no need to|not to)\\s+(?:(?:want|wish|need|have)\\s+(?:you\\s+)?to\\s+|ever\\s+)?(?:cancel|cancle|return)\\b(?:\\s+(?:it|this|(?:the |my )?(?:order|parcel|delivery)))?",
  '\\bmat\\s+(?:cancel|cancle|wapas)\\b(?:\\s+(?:karna|karo|karein|kijiye|bhejo|bhejna))?',
  '\\b(?:cancel|cancle|wapas|return)\\s+(?:mat|nahi|nahin|na)\\b(?:\\s+(?:karna|karo|karein|kijiye|bhejo|bhejna))?(?:\\s+hai)?',
  '(?:रद्द|कैंसिल|कैंसल|वापस)\\s*(?:मत|नहीं|ना|न(?![\\u0900-\\u097F]))(?:\\s*(?:करना|करो|करें|कीजिए|कीजिये|भेजो|भेजना|भेजें))?(?:\\s+है)?',
  'मत\\s+(?:रद्द|कैंसिल|कैंसल)(?:\\s*(?:करना|करो|करें|कीजिए))?',
  '(?:ரத்து|கேன்சல்)\\s*(?:செய்ய|பண்ண)?\\s*(?:வேண்டாம்|வேணாம்|கூடாது|செய்யாதீர்கள்|செய்யாதீங்க|செய்யாதே|பண்ணாதீர்கள்|பண்ணாதீங்க|பண்ணாதே)',
  'திருப்பி\\s*(?:அனுப்ப\\s*(?:வேண்டாம்|வேணாம்|கூடாது)|அனுப்பாதீர்கள்|அனுப்பாதீங்க)',
].join('|'), 'gi');

// "Not tomorrow" names the one day we must NOT book. English puts "not" before the day,
// Hindi, Hinglish and Tamil put it after.
const EN_DAY = '(?:this (?:morning|afternoon|evening)|tonight|day after tomorrow|tomorrow|today|sunday|monday|tuesday|wednesday|thursday|friday|saturday)';
const EN_SLOT = '(?:\\s+(?:in the )?(?:morning|afternoon|evening|night))?';
const NOT_DAY = new RegExp([
  `(?<!why )\\b(?:not(?: at)?(?: home)?(?: available)?(?: there)?|(?:won['’]?t|will not|can['’]?t|cannot) (?:be (?:home|there|available|in)|do|make it)|(?:(?:do not|don['’]?t) (?:want(?: it)?|send(?: it)?|deliver(?: it)?|come))|(?:nobody|no one|no ?body)(?: is| will be)?(?: at)? home|(?:away|busy|out))(?: on| the)? ${EN_DAY}${EN_SLOT}\\b`,
  `\\b${EN_DAY}${EN_SLOT} (?:(?:is |i am |i['’]m |i will be )?(?:not (?:possible|good|ok|okay|convenient|working|available|home|at home|there)|away|busy|out of)|(?:i )?(?:won['’]?t|will not|can['’]?t|cannot|doesn['’]?t|does not)(?: be (?:home|there|available)| work))\\b`,
  `\\b(?:aaj|kal|parso|${HG_WEEKDAYS.join('|')})(?: (?:subah|dopahar|shaam|sham))?(?: ko)?(?: main)?(?: ghar (?:par|pe))?(?: koi)? (?:nahi|nahin|mat)\\b(?!\\s*aay)(?: (?:aana|bhejo|bhejna|hoon|hun|rahunga|rahungi|hai))*`,
  `(?:आज|कल|परसों|${HI_WEEKDAYS.join('|')})(?:\\s*(?:सुबह|दोपहर|शाम))?(?:\\s*को)?(?:\\s*मैं)?(?:\\s*घर\\s*(?:पर|पे))?(?:\\s*कोई)?\\s*(?:नहीं|मत)(?!\\s*आय)(?:\\s*(?:आना|आइए|आइये|भेजो|भेजिए|हूँ|रहूँगा|रहूँगी|है))*`,
  `(?:${TA_WEEKDAYS.join('|')}|இன்று|இன்னைக்கு|நாளை மறுநாள்|நாளைக்கு|நாளை)(?!\\s*மறுநாள்)(?:\\s*(?:காலை|மதியம்|மாலை))?(?:\\s*நான்)?(?:\\s*வீட்டில்)?\\s*(?:வேண்டாம்|வேணாம்|இல்லை|இருக்க மாட்டேன்|முடியாது)`,
].join('|'), 'gi');

export function parseDate(text: string, today = todayIST()): string | undefined {
  const t = text.toLowerCase();
  if (has(t, /\bday ?after\b|\bparson?\b|परसों|நாளை மறுநாள்|நாளான்னைக்கு/)) return addDays(today, 2);
  if (has(t, /\btomorrow\b|\btm+r+w?\b|\btom+\b|\b2mo?r+o?w?\b|\bkal\b|कल|நாளை/)) return addDays(today, 1);
  if (has(t, /\btoday\b|\btonight\b|\bthis (?:morning|afternoon|evening)\b|\baaj\b|आज|இன்று|இன்னைக்கு/)) return today;
  const later = t.match(IN_DAYS);
  if (later) { const n = later[1] ?? later[2]; return addDays(today, COUNT[n] ?? Number(n)); }
  const day = WEEKDAYS.findIndex((d) => d.test(t));
  if (day >= 0) {
    const ahead = (day - new Date(today + 'T00:00:00Z').getUTCDay() + 7) % 7;
    return addDays(today, ahead);
  }
  // "24th", "24 Dec", "24 tarikh". "2nd floor" or "5th cross" is an address, not a date.
  // "26/12", day first as in India.
  const numeric = t.match(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(?:\d{4}|\d{2}))?(?![\d/])/);
  if (numeric) {
    const wanted = `${numeric[2].padStart(2, '0')}-${numeric[1].padStart(2, '0')}`;
    for (let n = 0; n <= 40; n++) if (addDays(today, n).slice(5) === wanted) return addDays(today, n);
  }
  const m = t.match(/(?<![\d/])(\d{1,2})(?:st|nd|rd|th)\b(?!\s*(?:floor|main|cross|stage|phase|block|sector|lane|street))|(?<![\d/])(\d{1,2})\s*(?=dec|jan|tarikh|tareekh|तारीख|தேதி)/);
  if (m) {
    const wanted = Number(m[1] ?? m[2]);
    // "26 jan" must not become 26 December.
    const month = t.slice(m.index! + m[0].length).match(/^\s*(?:of\s+)?(dec|jan)/)?.[1];
    for (let n = 0; n <= 40; n++) {
      const date = addDays(today, n);
      if (Number(date.slice(8)) === wanted && (!month || date.slice(5, 7) === (month === 'dec' ? '12' : '01'))) return date;
    }
  }
  // "dec 25", "january 2"
  const named = t.match(/\b(dec|jan)[a-z]*\.?\s+(\d{1,2})(?!\d)/);
  if (named) {
    const wanted = `${named[1] === 'dec' ? '12' : '01'}-${named[2].padStart(2, '0')}`;
    for (let n = 0; n <= 40; n++) if (addDays(today, n).slice(5) === wanted) return addDays(today, n);
  }
  return undefined;
}

// "5 pm", "10-12 baje", "before 12 pm". Hours outside the three slots give nothing, so we ask.
function clockSlot(t: string): Slot | undefined {
  const m = t.match(/(?<![\d:.\/])(\d{1,2})(?:[:.]\d{2})?\s*(?:(?:-|to|se)\s*\d{1,2}(?:[:.]\d{2})?\s*)?(?:(am|pm|a\.m|p\.m)(?![a-z])|baje|bje|बजे|மணி)/);
  if (!m || Number(m[1]) < 1 || Number(m[1]) > 12) return undefined;
  let hour = Number(m[1]) % 12;
  // Without am or pm, 1 to 8 means after noon: nobody expects a courier at 5 in the morning.
  if (m[2] ? m[2].startsWith('p') : hour < 9) hour += 12;
  const after = t.slice(m.index! + m[0].length);
  if (/\b(?:before|till|until|by)\s*$/.test(t.slice(0, m.index)) || /^\s*(?:se pehle|tak|से पहले|तक)/.test(after)) hour--;
  return hour >= 7 && hour < 12 ? 'morning' : hour >= 12 && hour < 16 ? 'afternoon' : hour >= 16 && hour < 20 ? 'evening' : undefined;
}

export function parseSlot(text: string): Slot | undefined {
  const t = text.toLowerCase();
  if (has(t, /morning|\bmrng\b|\bsuba?ha?\b|सुबह|காலை/)) return 'morning';
  if (has(t, /afternoon|noon|\bdopahar\b|\bdopehar\b|दोपहर|மதியம்/)) return 'afternoon';
  if (has(t, /evening|\bevng?\b|night|\bshaam\b|\bsham\b|\braat\b|शाम|रात|மாலை|சாயங்கால|சாயந்திர|இரவு/)) return 'evening';
  return clockSlot(t);
}

const PIN_WORD = '(?:pin\\s*code|pincode|pin|पिनकोड|பின்கோடு)';
const LANDMARK_AFTER = /(?:\bnear|\blandmark|\bopposite|\bopp\.?|\bbehind|\bnext to)\s*[:\-]?\s*([^,.।]+)/i;
const LANDMARK_BEFORE = /,\s*([^,.।]+?)\s*(?:के पास|के सामने|\bke paas\b|\bke pass\b|\bke saamne\b|அருகில்|பக்கத்தில்)/i;

// "26, evening" or "26/12 evening please" is a day and a time, not house number 26.
const ONLY_A_TIME = /^\d{1,2}(?:\/\d{1,2}(?:\/\d{2,4})?)?[\s,]*(?:(?:in the|on|morning|afternoon|evening|night|subah|dopahar|shaam|sham|please|pls|slot|time|ko|mein|me|सुबह|दोपहर|शाम|को|में|காலை|மதியம்|மாலை)[\s,.!।]*)*$/i;

// Hindi and Tamil digits become 0-9, and a pincode typed "560 038" becomes one number.
const plainDigits = (text: string) => text
  .replace(/[\u0966-\u096F]/g, (d) => String(d.charCodeAt(0) - 0x966))
  .replace(/[\u0BE6-\u0BEF]/g, (d) => String(d.charCodeAt(0) - 0xBE6))
  .replace(/(?<![\d+][\s-]?)\b([1-9]\d{2}) (\d{3})\b(?![\s-]?\d)/g, '$1$2');

export function parseAddress(text: string): Pick<Understanding, 'line1' | 'landmark' | 'pincode' | 'badPincode'> {
  text = plainDigits(text);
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
    if (rest.length >= 6 && !ONLY_A_TIME.test(rest)) out.line1 = rest;
  }
  return out;
}

// "Give me a moment" or "I don't know" answers our question without being an address.
const CHATTER = new RegExp([
  "\\b(?:wait|hold on|moment|minute|second|not sure|not now|not yet|no idea|don['’]?t know|do not know|dont know|let me|i['’]?ll|i will|i am|i['’]m|later|busy|sorry|thanks?)\\b",
  '\\b(?:ruk|ruko|rukiye|rukna|pata nahi|pata nahin|nahi pata|nahin pata|maloom nahi|malum nahi|baad mein|baad me|abhi|batata|batati|bataunga|bataungi|dekhta|dekhti|dekh ke)\\b',
  'रुक|मिनट|पता नहीं|नहीं पता|मालूम नहीं|बाद में|अभी|बताता|बताती|बताऊँगा|बताऊंगा|देखकर|देखता',
  'நிமிடம்|நிமிஷம்|காத்திரு|இருங்கள்|இருங்க|தெரியாது|தெரியவில்லை|தெரியல|பிறகு|அப்புறம்|சொல்கிறேன்|சொல்றேன்',
].join('|'), 'i');

// Is this free-text reply usable as the house address or the landmark we asked for?
// A house address needs a number or a place word; a landmark may be just a shop name.
export function isAddressText(text: string, field: 'line1' | 'landmark'): boolean {
  const t = text.trim();
  if (!t || t.includes('?') || CHATTER.test(t)) return false;
  if (field === 'line1') return /\p{Nd}/u.test(t) || looksLikeAddress(t);
  return looksLikeAddress(t) || t.split(/\s+/).length <= 6;
}

export function parseMessage(text: string, today = todayIST()): Understanding {
  text = plainDigits(text);
  // Order matters: safety first, then the things that change the shipment.
  if (has(text, STOP)) return { intent: 'stop' };
  const calm = text.replace(DOUBT, ' ');
  if (calm !== text && ASKING.test(text) && !has(calm, ABUSE)) {
    const date = parseDate(text, today), slot = parseSlot(text);
    return { ...(date && slot ? { intent: 'schedule' as const, date, slot } : { intent: 'question' as const }), topics: ['sender'] };
  }
  if (has(text, ABUSE)) return { intent: 'abuse' };
  // Cut out "don't cancel" and read what is left: often a new day, sometimes nothing.
  const kept = text.replace(KEEP, ' ');
  if (kept !== text) {
    const other = parseMessage(kept, today);
    return ['unclear', 'no', 'yes', 'greeting', 'thanks'].includes(other.intent) ? { intent: 'keep' } : other;
  }
  // Cut out the rejected day and read what is left. With nothing left, ask which day.
  const notDays = text.match(NOT_DAY)?.map((m) => parseDate(m, today)).filter((d): d is string => Boolean(d));
  if (notDays?.length) {
    const left = text.replace(NOT_DAY, ' ');
    const other = parseMessage(left, today);
    const nothing = ['unclear', 'no', 'yes', 'greeting', 'thanks', 'offtopic'].includes(other.intent);
    return { ...(nothing ? { intent: 'schedule' as const, slot: parseSlot(left) } : other), notDates: notDays };
  }
  // Cut out "not online" and read what is left. With nothing left they want to pay cash: ask which day.
  const cash = text.replace(NOT_ONLINE, ' ');
  if (cash !== text) {
    const other = parseMessage(cash, today);
    return ['unclear', 'no', 'yes', 'greeting', 'thanks', 'offtopic'].includes(other.intent) ? { intent: 'schedule' } : other;
  }
  if (has(text, DISCOUNT)) {
    // "Refund, or can I cancel?" asks two things: refuse the refund, still offer the cancel.
    const rest = text.replace(new RegExp(DISCOUNT, 'gi'), ' ');
    return has(fixTypos(rest), RTO) ? { intent: 'rto', topics: ['refund'] } : { intent: 'discount' };
  }

  // Addresses are read exactly as typed; typo repair would damage street names.
  const address = parseAddress(text);
  if (address.line1 || address.pincode || address.badPincode) return { intent: 'address', ...address };
  text = fixTypos(text);
  if (has(text, CHANGE_ADDRESS)) return { intent: 'change_address' };
  const topics = findTopics(text);
  if (topics[0] === 'private') return { intent: 'question', topics };
  if (has(text, RTO)) return { intent: 'rto', topics };
  if (has(text, RESCHEDULE)) return { intent: 'schedule', date: parseDate(text, today), slot: parseSlot(text) };
  if (topics.length) {
    // "Come tomorrow evening, and how much is it?" is a request and a question.
    const request = { date: parseDate(text, today), slot: parseSlot(text) };
    if (request.date && request.slot && !topics.includes('time')) return { intent: 'schedule', ...request, topics };
    return { intent: 'question', topics };
  }
  if (has(text, AGAIN)) return { intent: 'schedule', date: parseDate(text, today), slot: parseSlot(text) };
  if (has(text, PREPAID)) return { intent: 'prepaid' };
  if (has(text, THANKS)) return { intent: 'thanks' };
  if (has(text, GREETING)) return { intent: 'greeting' };

  const date = parseDate(text, today);
  const slot = parseSlot(text);
  if (has(text, OFFTOPIC) && !slot) return { intent: 'offtopic' };
  if (date || slot) return { intent: 'schedule', date, slot };
  if (has(text, YES)) return { intent: 'yes' };
  if (has(text, NO)) return { intent: 'no' };
  return { intent: 'unclear', ...(address.landmark ? { landmark: address.landmark } : {}) };
}
