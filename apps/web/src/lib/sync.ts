import { api, ApiError, NetworkError } from './api';
import { listQueue, updateQueued, pruneQueue } from './offline';

let running = false;

/**
 * ส่งรายการขายที่ค้างในคิวเข้า server ทีละรายการ (ตามลำดับเวลา)
 * - ใช้ idempotencyKey เดิม → server ไม่สร้างบิลซ้ำแม้ส่งซ้ำ
 * - ถ้า server ปฏิเสธ (สต็อกไม่พอ ราคาเปลี่ยน ฯลฯ) → สถานะ CONFLICT ให้ผู้ใช้ตัดสินใจ
 * - ถ้ายังติดต่อไม่ได้ → คงสถานะ PENDING ไว้ลองใหม่ภายหลัง
 */
export async function syncPending(): Promise<{ synced: number; conflicts: number; offline: boolean }> {
  if (running) return { synced: 0, conflicts: 0, offline: false };
  running = true;
  let synced = 0;
  let conflicts = 0;
  try {
    const items = (await listQueue()).filter((q) => q.status === 'PENDING' || q.status === 'SYNCING').sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (const q of items) {
      await updateQueued(q.idempotencyKey, { status: 'SYNCING', attempts: q.attempts + 1 });
      try {
        const r = await api<{ sale: { id: string; saleNo: string } }>('POST', '/sales', { ...q.payload, source: 'OFFLINE_SYNC' });
        await updateQueued(q.idempotencyKey, { status: 'SYNCED', saleNo: r.sale.saleNo, saleId: r.sale.id, syncedAt: new Date().toISOString(), lastError: null });
        synced++;
      } catch (e) {
        if (e instanceof NetworkError) {
          await updateQueued(q.idempotencyKey, { status: 'PENDING', lastError: e.message });
          return { synced, conflicts, offline: true };
        }
        if (e instanceof ApiError && e.status === 401) {
          await updateQueued(q.idempotencyKey, { status: 'PENDING', lastError: 'กรุณาเข้าสู่ระบบใหม่เพื่อส่งรายการ' });
          return { synced, conflicts, offline: false };
        }
        await updateQueued(q.idempotencyKey, { status: 'CONFLICT', lastError: (e as Error).message, errorCode: e instanceof ApiError ? e.code : null });
        conflicts++;
      }
    }
    await pruneQueue();
    return { synced, conflicts, offline: false };
  } finally {
    running = false;
  }
}
