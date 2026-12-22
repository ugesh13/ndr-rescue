// All delivery dates are Indian Standard Time, whatever timezone the server is in.
import type { Slot } from './types.ts';

const IST_MS = 5.5 * 60 * 60 * 1000;

export function todayIST(now = new Date()): string {
  return new Date(now.getTime() + IST_MS).toISOString().slice(0, 10);
}

export function addDays(date: string, n: number): string {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export const isSunday = (date: string): boolean => new Date(date + 'T00:00:00Z').getUTCDay() === 0;

// The IST hour at which each delivery slot is over.
const SLOT_END: Record<Slot, number> = { morning: 12, afternoon: 16, evening: 20 };

export function isSlotOver(date: string, slot: Slot, now = new Date()): boolean {
  const today = todayIST(now);
  return date < today || (date === today && new Date(now.getTime() + IST_MS).getUTCHours() >= SLOT_END[slot]);
}

export const openSlots = (date: string): Slot[] => (Object.keys(SLOT_END) as Slot[]).filter((s) => !isSlotOver(date, s));

// TMS rule: today to 3 days ahead, never Sunday. Today drops out once its last slot is over.
export function isAllowedDate(date: string, today = todayIST()): boolean {
  return date >= today && date <= addDays(today, 3) && !isSunday(date) && !isSlotOver(date, 'evening');
}

export function allowedDates(today = todayIST()): string[] {
  return [0, 1, 2, 3].map((n) => addDays(today, n)).filter((d) => !isSunday(d) && !isSlotOver(d, 'evening'));
}
