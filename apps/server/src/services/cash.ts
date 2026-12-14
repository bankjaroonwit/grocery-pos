import { CashMovementType, Prisma } from '@prisma/client';
import { Dec, dec, money, sum } from '@grocery-pos/shared';
import { Tx } from '../db';
import { conflict } from '../lib/errors';

/** ดึงกะที่เปิดอยู่ พร้อมล็อกแบบ FOR SHARE (กันการปิดกะระหว่างที่กำลังบันทึกรายการ) */
export async function getOpenSessionLocked(tx: Tx, required: true): Promise<{ id: string }>;
export async function getOpenSessionLocked(tx: Tx, required: false): Promise<{ id: string } | null>;
export async function getOpenSessionLocked(tx: Tx, required: boolean) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM cash_sessions WHERE status = 'OPEN' FOR SHARE`;
  if (!rows.length) {
    if (required) throw conflict('ยังไม่ได้เปิดกะเงินสด กรุณาเปิดกะก่อนทำรายการ', 'NO_OPEN_SESSION');
    return null;
  }
  return rows[0];
}

export async function addCashMovement(
  tx: Tx,
  p: { sessionId: string; type: CashMovementType; amount: Dec; refType?: string; refId?: string; note?: string | null; userId: string },
) {
  if (p.amount.isZero()) return;
  await tx.cashMovement.create({
    data: {
      cashSessionId: p.sessionId,
      type: p.type,
      amount: money(p.amount).toFixed(2),
      refType: p.refType ?? null,
      refId: p.refId ?? null,
      note: p.note ?? null,
      userId: p.userId,
    },
  });
}

export async function sessionSummary(tx: Tx, sessionId: string) {
  const movements = await tx.cashMovement.groupBy({
    by: ['type'],
    where: { cashSessionId: sessionId },
    _sum: { amount: true },
  });
  const byType: Record<string, string> = {};
  for (const m of movements) byType[m.type] = money(dec(m._sum.amount)).toFixed(2);
  const expectedCash = money(sum(movements.map((m) => dec(m._sum.amount))));
  const transfer = await tx.payment.aggregate({
    where: { cashSessionId: sessionId, method: 'TRANSFER', voidedAt: null },
    _sum: { amount: true },
  });
  const sales = await tx.sale.aggregate({
    where: { cashSessionId: sessionId, status: 'COMPLETED' },
    _sum: { total: true, creditAmount: true },
    _count: true,
  });
  return {
    byType,
    expectedCash: expectedCash.toFixed(2),
    transferReceived: money(dec(transfer._sum.amount)).toFixed(2),
    salesTotal: money(dec(sales._sum.total)).toFixed(2),
    creditSales: money(dec(sales._sum.creditAmount)).toFixed(2),
    saleCount: sales._count,
  };
}

export type CashSessionWithSummary = Prisma.CashSessionGetPayload<object> & { summary: Awaited<ReturnType<typeof sessionSummary>> };
