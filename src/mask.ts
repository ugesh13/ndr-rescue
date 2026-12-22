// Legal constraint: no phone numbers or addresses in logs or third-party AI calls.
export function maskPhone(phone: string): string {
  return phone.length < 4 ? '****' : '******' + phone.slice(-4);
}

// Replaces anything that identifies a person or place before text leaves our server.
// Seven or more digits, however they are spaced, in any script. Ids like UUIDs, AWBs and
// timestamps touch letters or dashes on one side, so they are left alone.
const DIGIT_RUN = /(?<![\p{L}\p{N}_-])(?![0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-)\+?\(?\p{Nd}(?:[\s().-]{0,3}\p{Nd}){6,}(?![\p{L}\p{N}_-])/gu;
// A number spelled out: six or more digit words in a row.
const DIGIT_WORD = '(?:zero|one|two|three|four|five|six|seven|eight|nine|double|triple|shunya|ek|do|teen|chaar|char|paanch|panch|chhe|che|saat|aath|nau|शून्य|एक|दो|तीन|चार|पांच|पाँच|छह|छः|सात|आठ|नौ|பூஜ்யம்|ஒன்று|இரண்டு|மூன்று|நான்கு|ஐந்து|ஆறு|ஏழு|எட்டு|ஒன்பது)';
const SPELLED_NUMBER = new RegExp(`(?<![\\p{L}\\p{M}])${DIGIT_WORD}(?:[\\s,.-]+${DIGIT_WORD}){5,}(?![\\p{L}\\p{M}])`, 'giu');
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function maskPII(text: string, known: string[] = []): string {
  let out = text;
  for (const k of known) {
    if (k && k.length > 2) out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(k)}(?![\\p{L}\\p{N}])`, 'giu'), '[REDACTED]');
  }
  return out
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[EMAIL]')
    .replace(/(\+?91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/g, '[PHONE]')
    .replace(DIGIT_RUN, '[PHONE]')
    .replace(SPELLED_NUMBER, '[PHONE]')
    .replace(/\b\d{6}\b/g, '[PINCODE]')
    // house numbers like "B-17", "Flat 302", "Plot 9" and everything up to the next full stop
    .replace(/\b(flat|house|plot|door|shop|no\.?|h\.?no)\s*[-#:]?\s*\d+[^.।\n]*/gi, '[ADDRESS]')
    .replace(/\b\d{1,4}\s+(?:[A-Za-z.]+\s+){0,3}(?:road|rd|street|nagar|colony|lane|marg)\b[^.।\n\x22]*/gi, '[ADDRESS]')
    .replace(/\b[A-Z]-\d+\b[^.।\n]*/g, '[ADDRESS]')
    .replace(/\b\d{1,4}[,/]\s*[A-Z\u0900-\u097F\u0B80-\u0BFF][^.।\n\x22]{4,}/g, '[ADDRESS]');
}

// Addresses cannot be masked reliably, so anything that hints at one is not sent at all.
// The cost of a false alarm is small: the customer is asked to say it another way.
const PLACE_HINTS = /\b(bhavan|bhawan|niwas|nivas|chowk|kunj|bagh|kothi|villa|salai|vihar|puram|enclave|residency|towers?|heights|chawl|pura|ganj|mall|market|bazaar|mandir|gate|tank|park|ghar|rehta|rehti|rehte|pata)\b|\b(i|we) (live|stay|reside)\b|\bmy (home|house|place) is\b|\bcome to\b|घर|रहत[ेीा]|पता|निवास|भवन|चौक|मोहल्ल|नगर|कॉलोनी|வீடு|வீட்ட|வசிக்க|முகவரி|சாலை|இல்லம்|குடியிருப்/i;

// Used to keep addresses away from the AI model.
export function looksLikeAddress(text: string): boolean {
  return /\b\d{6}\b/.test(text) || text.split(',').length > 2 || maskPII(text).includes('[ADDRESS]') || PLACE_HINTS.test(text)
    ||/\b(road|street|nagar|colony|near|opposite|behind|flat|house|floor|gali|lane|marg|apartments?|sector|block|society|temple|ke paas|ke peeche)\b|के पास|गली|मोहल्ला|रोड|நகர்|தெரு|அருகில்/i.test(text);
}

export function looksLikeQuestion(text: string): boolean {
  return /\?|^\s*(what|where|when|who|which|why|how|can|is|are|do|will)\b|\b(kya|kab|kahan|kaun|kyu|kyun|kaise)\b|क्या|कब|कहाँ|कहां|कौन|क्यों|कैसे|என்ன|எப்போது|எங்கே|யார்|ஏன்|எப்படி/i.test(text);
}

export function log(event: string, data: Record<string, unknown> = {}): void {
  console.log(maskPII(JSON.stringify({ at: new Date().toISOString(), event, ...data })));
}
