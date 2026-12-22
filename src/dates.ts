// All delivery dates are Indian Standard Time, whatever timezone the server is in.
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

// TMS rule: today to 3 days ahead, never Sunday.
export function isAllowedDate(date: string, today = todayIST()): boolean {
  return date >= today && date <= addDays(today, 3) && !isSunday(date);
}

export function allowedDates(today = todayIST()): string[] {
  return [0, 1, 2, 3].map((n) => addDays(today, n)).filter((d) => !isSunday(d));
}
