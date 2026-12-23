// Per-brand settings (config/brands.json): signature, allowed actions, tone and allowed languages.
//   tone: "standard" or "formal" (changes the greeting of the first message).
//   languages: any of "en", "hi", "hinglish", "ta". A customer using another one gets the first listed.
// The reminder delay is not a brand setting: it is REMINDER_MINUTES in wrangler.jsonc (default 30).
import brands from '../config/brands.json' with { type: 'json' };
import type { Action, Lang, Ndr } from './types.ts';

export type Tone = 'standard' | 'formal';
export interface BrandConfig { signature: string; actions: Action['type'][]; tone: Tone; languages: Lang[] }

const all = brands as unknown as Record<string, Partial<BrandConfig>> & { default: BrandConfig };

export const brandConfig = (brand: string): BrandConfig => ({ ...all.default, ...all[brand] });

// The language we reply in: the customer's if the brand allows it, else the brand's first one.
// A list with no usable language is a typing mistake, so it restricts nothing.
export function brandLang(brand: string, lang: Lang): Lang {
  const allowed = brandConfig(brand).languages.filter((l) => all.default.languages.includes(l));
  return !allowed.length || allowed.includes(lang) ? lang : allowed[0];
}

// 613 of the 2,000 pilot NDRs (31%) have no preferred language. In the other 1,387 the language
// always follows the city, so we use the city for the first message. After that the agent
// answers in whatever language the customer writes.
const CITY_LANG: Record<string, Lang> = {
  chennai: 'ta', coimbatore: 'ta',
  delhi: 'hi', jaipur: 'hi', lucknow: 'hi', mumbai: 'hi', patna: 'hi',
};
export const firstLanguage = (ndr: Ndr): Lang =>
  ndr.customer.preferred_language ?? CITY_LANG[ndr.address.city.trim().toLowerCase()] ?? 'en';
