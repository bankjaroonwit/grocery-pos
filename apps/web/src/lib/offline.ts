import { openDB, DBSchema, IDBPDatabase } from 'idb';
import type { PricingPromotion } from '@grocery-pos/shared';

/**
 * IndexedDB — ใช้เป็น "คิวชั่วคราว" และแคชรายการสินค้าเท่านั้น
 * ฐานข้อมูลหลักคือ PostgreSQL บน server — รายการในคิวยังไม่ถือว่าเป็นการขายสำเร็จจนกว่า server ยืนยัน
 */
export interface CatalogUnit {
  id: string;
  factor: string;
  isBase: boolean;
  unit: { name: string };
  barcodes: { code: string }[];
  prices: { tier: 'RETAIL' | 'WHOLESALE'; minQty: string; price: string }[];
}
export interface CatalogProduct {
  id: string;
  sku: string;
  name: string;
  categoryId: string | null;
  imagePath: string | null;
  trackExpiry: boolean;
  balance: { qtyOnHand: string } | null;
  units: CatalogUnit[];
}
export interface Catalog {
  generatedAt: string;
  products: CatalogProduct[];
  promotions: PricingPromotion[];
}

export type QueueStatus = 'PENDING' | 'SYNCING' | 'CONFLICT' | 'SYNCED' | 'CANCELLED';
export interface QueuedSale {
  idempotencyKey: string;
  payload: Record<string, unknown>;
  summary: { total: string; itemCount: number; customerName?: string | null };
  status: QueueStatus;
  createdAt: string;
  attempts: number;
  lastError?: string | null;
  errorCode?: string | null;
  saleNo?: string | null;
  saleId?: string | null;
  syncedAt?: string | null;
}

interface PosDB extends DBSchema {
  kv: { key: string; value: unknown };
  queue: { key: string; value: QueuedSale; indexes: { status: string } };
}

let dbp: Promise<IDBPDatabase<PosDB>> | null = null;
function db() {
  if (!dbp) {
    dbp = openDB<PosDB>('grocery-pos', 1, {
      upgrade(d) {
        d.createObjectStore('kv');
        const q = d.createObjectStore('queue', { keyPath: 'idempotencyKey' });
        q.createIndex('status', 'status');
      },
    });
  }
  return dbp;
}

export async function saveCatalog(c: Catalog) {
  await (await db()).put('kv', c, 'catalog');
}
export async function loadCatalog(): Promise<Catalog | null> {
  return ((await (await db()).get('kv', 'catalog')) as Catalog | undefined) ?? null;
}
export async function kvGet<T>(key: string): Promise<T | null> {
  return ((await (await db()).get('kv', key)) as T | undefined) ?? null;
}
export async function kvSet(key: string, v: unknown) {
  await (await db()).put('kv', v, key);
}

export async function enqueueSale(q: QueuedSale) {
  await (await db()).put('queue', q);
  window.dispatchEvent(new Event('queue:changed'));
}
export async function updateQueued(key: string, patch: Partial<QueuedSale>) {
  const d = await db();
  const cur = await d.get('queue', key);
  if (!cur) return;
  await d.put('queue', { ...cur, ...patch });
  window.dispatchEvent(new Event('queue:changed'));
}
export async function listQueue(): Promise<QueuedSale[]> {
  const all = await (await db()).getAll('queue');
  return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export async function pendingCount(): Promise<number> {
  const all = await (await db()).getAll('queue');
  return all.filter((q) => q.status === 'PENDING' || q.status === 'SYNCING' || q.status === 'CONFLICT').length;
}
/** ลบรายการที่ซิงก์สำเร็จแล้วเกิน 7 วัน */
export async function pruneQueue() {
  const d = await db();
  const cutoff = new Date(Date.now() - 7 * 86400e3).toISOString();
  for (const q of await d.getAll('queue')) if ((q.status === 'SYNCED' || q.status === 'CANCELLED') && q.createdAt < cutoff) await d.delete('queue', q.idempotencyKey);
}

export function deviceId(): string {
  let id = localStorage.getItem('gpos-device-id');
  if (!id) {
    id = `dev-${crypto.randomUUID().slice(0, 8)}`;
    localStorage.setItem('gpos-device-id', id);
  }
  return id;
}
