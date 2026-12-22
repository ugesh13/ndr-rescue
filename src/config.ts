// Per-brand settings (config/brands.json): which actions are allowed, and the reminder delay.
import { readFileSync } from 'node:fs';
import type { Action } from './types.ts';

export interface BrandConfig { signature: string; actions: Action['type'][] }

const all = JSON.parse(readFileSync(new URL('../config/brands.json', import.meta.url), 'utf8')) as
  Record<string, Partial<BrandConfig>> & { default: BrandConfig };

export const brandConfig = (brand: string): BrandConfig => ({ ...all.default, ...all[brand] });
