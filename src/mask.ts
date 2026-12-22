// Legal constraint: no phone numbers or addresses in logs or third-party AI calls.
export function maskPhone(phone: string): string {
  return phone.length < 4 ? '****' : '******' + phone.slice(-4);
}

// Replaces anything that identifies a person or place before text leaves our server.
export function maskPII(text: string, known: string[] = []): string {
  let out = text;
  for (const k of known) if (k && k.length > 2) out = out.split(k).join('[REDACTED]');
  return out
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[EMAIL]')
    .replace(/(\+?91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/g, '[PHONE]')
    .replace(/\b\d{6}\b/g, '[PINCODE]')
    // house numbers like "B-17", "Flat 302", "Plot 9" and everything up to the next full stop
    .replace(/\b(flat|house|plot|door|shop|no\.?|h\.?no)\s*[-#:]?\s*\d+[^.।\n]*/gi, '[ADDRESS]')
    .replace(/\b\d{1,4}\s+(?:[A-Za-z.]+\s+){0,3}(?:road|rd|street|nagar|colony|lane|marg)\b[^.।\n\x22]*/gi, '[ADDRESS]')
    .replace(/\b[A-Z]-\d+\b[^.।\n]*/g, '[ADDRESS]')
    .replace(/\b\d{1,4}[,/]\s*[A-Z\u0900-\u097F\u0B80-\u0BFF][^.।\n\x22]{4,}/g, '[ADDRESS]');
}

// Used to keep addresses away from the AI model.
export function looksLikeAddress(text: string): boolean {
  return /\b\d{6}\b/.test(text) || text.split(',').length > 2 || maskPII(text).includes('[ADDRESS]')
    || /\b(road|street|nagar|colony|near|opposite|behind|flat|house|floor|gali|lane|marg|apartments?|sector|block|society|temple|ke paas|ke peeche)\b|के पास|गली|मोहल्ला|रोड|நகர்|தெரு|அருகில்/i.test(text);
}

export function looksLikeQuestion(text: string): boolean {
  return /\?|^\s*(what|where|when|who|which|why|how|can|is|are|do|will)\b|\b(kya|kab|kahan|kaun|kyu|kyun|kaise)\b|क्या|कब|कहाँ|कहां|कौन|क्यों|कैसे|என்ன|எப்போது|எங்கே|யார்|ஏன்|எப்படி/i.test(text);
}

export function log(event: string, data: Record<string, unknown> = {}): void {
  console.log(maskPII(JSON.stringify({ at: new Date().toISOString(), event, ...data })));
}
