import { formatBaht, formatQty } from '@grocery-pos/shared';
export { formatBaht, formatQty };

const dtf = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'short' });
const df = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', dateStyle: 'medium' });

export function fmtDateTime(v: string | Date | null | undefined) {
  if (!v) return '-';
  return dtf.format(new Date(v));
}
export function fmtDate(v: string | Date | null | undefined) {
  if (!v) return '-';
  const s = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00+07:00` : v;
  return df.format(new Date(s));
}
export function todayStr() {
  return new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
}
export function daysAgo(n: number) {
  return new Date(Date.now() + 7 * 3600e3 - n * 86400e3).toISOString().slice(0, 10);
}
export function monthStartStr() {
  return todayStr().slice(0, 8) + '01';
}
export const baht = (v: unknown) => `฿${formatBaht(v as string)}`;
