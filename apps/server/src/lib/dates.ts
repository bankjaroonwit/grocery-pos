/** เครื่องมือวันที่ตามเขตเวลา Asia/Bangkok (UTC+7 ไม่มี DST) */
const OFFSET_MS = 7 * 3600 * 1000;

export function bangkokToday(now = new Date()): string {
  return new Date(now.getTime() + OFFSET_MS).toISOString().slice(0, 10);
}

/** ช่วงเวลา UTC ของวันที่ (ตามเวลาไทย) from..to (รวม to) */
export function bangkokRange(from: string, to: string): { start: Date; end: Date } {
  const start = new Date(`${from}T00:00:00.000+07:00`);
  const end = new Date(new Date(`${to}T00:00:00.000+07:00`).getTime() + 24 * 3600 * 1000);
  return { start, end };
}

export function addDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function dateOnly(ymd: string): Date {
  return new Date(`${ymd}T00:00:00.000Z`);
}

export function monthStart(ymd: string): string {
  return ymd.slice(0, 8) + '01';
}

export function yymmdd(now = new Date()): string {
  return bangkokToday(now).replace(/-/g, '').slice(2);
}
