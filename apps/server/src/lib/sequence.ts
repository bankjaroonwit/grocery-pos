import { Tx } from '../db';
import { yymmdd } from './dates';

/**
 * เลขที่เอกสารแบบต่อเนื่องรายวัน เช่น S261209-0001
 * ใช้ UPSERT ... RETURNING ภายใน transaction จึงไม่ซ้ำแม้ทำรายการพร้อมกัน
 */
export async function nextDocNo(tx: Tx, prefix: string, now = new Date()): Promise<string> {
  const day = yymmdd(now);
  const key = `${prefix}-${day}`;
  const rows = await tx.$queryRaw<{ last_value: number }[]>`
    INSERT INTO document_sequences (key, last_value) VALUES (${key}, 1)
    ON CONFLICT (key) DO UPDATE SET last_value = document_sequences.last_value + 1
    RETURNING last_value`;
  return `${prefix}${day}-${String(rows[0].last_value).padStart(4, '0')}`;
}

export async function nextCounter(tx: Tx, key: string): Promise<number> {
  const rows = await tx.$queryRaw<{ last_value: number }[]>`
    INSERT INTO document_sequences (key, last_value) VALUES (${key}, 1)
    ON CONFLICT (key) DO UPDATE SET last_value = document_sequences.last_value + 1
    RETURNING last_value`;
  return rows[0].last_value;
}
