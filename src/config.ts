// Per-brand settings (config/brands.json): which actions are allowed, and the reminder delay.
import brands from '../config/brands.json' with { type: 'json' };
import type { Action, Lang, Ndr } from './types.ts';

export interface BrandConfig { signature: string; actions: Action['type'][] }

const all = brands as unknown as Record<string, Partial<BrandConfig>> & { default: BrandConfig };

export const brandConfig = (brand: string): BrandConfig => ({ ...all.default, ...all[brand] });

// 613 of the 2,000 pilot NDRs (31%) have no preferred language. In the other 1,387 the language
// always follows the city, so we use the city for the first message. After that the agent
// answers in whatever language the customer writes.
const CITY_LANG: Record<string, Lang> = {
  chennai: 'ta', coimbatore: 'ta',
  delhi: 'hi', jaipur: 'hi', lucknow: 'hi', mumbai: 'hi', patna: 'hi',
};
export const firstLanguage = (ndr: Ndr): Lang =>
  ndr.customer.preferred_language ?? CITY_LANG[ndr.address.city.trim().toLowerCase()] ?? 'en';
