// Per-brand settings (config/brands.json): which actions are allowed, and the reminder delay.
import brands from '../config/brands.json' with { type: 'json' };
import type { Action } from './types.ts';

export interface BrandConfig { signature: string; actions: Action['type'][] }

const all = brands as unknown as Record<string, Partial<BrandConfig>> & { default: BrandConfig };

export const brandConfig = (brand: string): BrandConfig => ({ ...all.default, ...all[brand] });
