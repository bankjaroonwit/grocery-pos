import { z } from 'zod';
import { D, dec, money } from '@grocery-pos/shared';
import { prisma, withTx } from '../db';
import { AuthUser } from '../middleware/auth';
import { badRequest, conflict, notFound } from '../lib/errors';
import { dateStr, decimalStr, optionalText, qtyStr, uuid } from '../lib/validate';
import { nextDocNo } from '../lib/sequence';
import { audit, AuditCtx } from '../lib/audit';
import { StockLedger, lineCost } from './inventory';

export const adjustmentSchema = z.object({
  type: z.enum(['ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'DAMAGE', 'LOSS', 'EXPIRED_WRITE_OFF']),
  reason: z.string().trim().min(1, 'กรุณาระบุเหตุผล').max(300),
  items: z
    .array(
      z.object({
        productId: uuid(),
        /** จำนวนหน่วยฐาน */
        qty: qtyStr(),
        lotId: uuid().optional().nullable(),
        /** ปรับเพิ่ม: ต้นทุนต่อหน่วย (ไม่ระบุ = ใช้ต้นทุนเฉลี่ยปัจจุบัน) */
        unitCost: decimalStr({ min: 0, dp: 6 }).optional().nullable(),
        lotNo: optionalText(100),
        expDate: dateStr().optional().nullable(),
      }),
    )
    .min(1),
});

/** ปรับสต็อก — ต้องมีเหตุผลและบันทึกผู้ดำเนินการเสมอ */
export async function createAdjustment(input: z.infer<typeof adjustmentSchema>, user: AuthUser, actx: AuditCtx) {
  return withTx(async (tx) => {
    const adjId = crypto.randomUUID();
    const adjNo = await nextDocNo(tx, 'ADJ');
    const ledger = await StockLedger.lock(tx, input.items.map((i) => i.productId), user.id);
    const products = await tx.product.findMany({ where: { id: { in: input.items.map((i) => i.productId) } } });
    const rows = [];
    for (const it of input.items) {
      const p = products.find((x) => x.id === it.productId);
      if (!p) throw notFound('ไม่พบสินค้า');
      const ref = { type: input.type, refType: 'ADJUSTMENT', refId: adjId, reason: input.reason };
      if (input.type === 'ADJUSTMENT_IN') {
        const cost = it.unitCost != null ? dec(it.unitCost) : ledger.balance(it.productId).avg;
        if (p.trackExpiry && !it.expDate) throw badRequest(`สินค้า "${p.name}" ต้องระบุวันหมดอายุ`);
        const lot = await ledger.receive({ productId: it.productId, baseQty: dec(it.qty), unitCost: cost, lotNo: it.lotNo || `ADJ-${adjNo}`, expDate: it.expDate, sourceType: 'ADJ' }, ref);
        rows.push({ productId: it.productId, lotId: lot.id, qty: dec(it.qty).toFixed(4), unitCost: cost.toFixed(6), totalCost: lineCost(dec(it.qty), cost).toFixed(2) });
      } else {
        const res = await ledger.deduct({ productId: it.productId, baseQty: dec(it.qty), lotId: it.lotId, expiredPolicy: 'ALLOW', productName: p.name }, ref);
        rows.push({ productId: it.productId, lotId: it.lotId ?? null, qty: dec(it.qty).toFixed(4), unitCost: res.unitCost.toFixed(6), totalCost: lineCost(dec(it.qty), res.unitCost).toFixed(2) });
      }
    }
    const adj = await tx.stockAdjustment.create({
      data: { id: adjId, adjNo, type: input.type, reason: input.reason, userId: user.id, items: { create: rows } },
      include: { items: true },
    });
    await audit(tx, actx, 'STOCK_ADJUST', 'stock_adjustment', adjId, { after: { adjNo, type: input.type, reason: input.reason, items: rows } });
    return adj;
  });
}

// ───────── Stock counts ─────────
export const createCountSchema = z.object({
  note: optionalText(300),
  productIds: z.array(uuid()).optional(),
  categoryId: uuid().optional().nullable(),
});

export async function createStockCount(input: z.infer<typeof createCountSchema>, user: AuthUser, actx: AuditCtx) {
  return withTx(async (tx) => {
    const products = await tx.product.findMany({
      where: {
        deletedAt: null,
        isActive: true,
        ...(input.productIds?.length ? { id: { in: input.productIds } } : {}),
        ...(input.categoryId ? { categoryId: input.categoryId } : {}),
      },
      include: { balance: true },
      orderBy: { name: 'asc' },
    });
    if (!products.length) throw badRequest('ไม่มีสินค้าให้ตรวจนับ');
    const countNo = await nextDocNo(tx, 'CNT');
    const sc = await tx.stockCount.create({
      data: {
        countNo, note: input.note, createdById: user.id,
        items: { create: products.map((p) => ({ productId: p.id, systemQty: p.balance?.qtyOnHand ?? 0 })) },
      },
    });
    await audit(tx, actx, 'COUNT_CREATE', 'stock_count', sc.id, { after: { countNo, items: products.length } });
    return sc;
  });
}

export const updateCountSchema = z.object({
  items: z.array(z.object({ productId: uuid(), countedQty: decimalStr({ min: 0, dp: 4 }).nullable(), note: optionalText(200) })),
});

export async function updateStockCount(id: string, input: z.infer<typeof updateCountSchema>) {
  return withTx(async (tx) => {
    const sc = await tx.stockCount.findUnique({ where: { id } });
    if (!sc) throw notFound();
    if (sc.status !== 'DRAFT') throw conflict('ใบตรวจนับนี้ปิดแล้ว', 'COUNT_CLOSED');
    for (const it of input.items) {
      await tx.stockCountItem.update({
        where: { stockCountId_productId: { stockCountId: id, productId: it.productId } },
        data: { countedQty: it.countedQty, note: it.note },
      });
    }
    return tx.stockCount.findUnique({ where: { id }, include: { items: true } });
  });
}

/**
 * ยืนยันผลตรวจนับ: ส่วนต่าง = จำนวนที่นับได้ − ยอดในระบบ "ณ เวลายืนยัน"
 * (ควรยืนยันทันทีหลังนับ เพื่อไม่ให้การขายระหว่างนับทำให้ส่วนต่างคลาดเคลื่อน)
 */
export async function postStockCount(id: string, user: AuthUser, actx: AuditCtx) {
  return withTx(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM stock_counts WHERE id = ${id}::uuid FOR UPDATE`;
    if (!rows.length) throw notFound();
    const sc = await tx.stockCount.findUniqueOrThrow({ where: { id }, include: { items: true } });
    if (sc.status !== 'DRAFT') throw conflict('ใบตรวจนับนี้ปิดแล้ว', 'COUNT_CLOSED');
    const counted = sc.items.filter((i) => i.countedQty !== null);
    if (!counted.length) throw badRequest('ยังไม่ได้กรอกจำนวนที่นับได้');
    const ledger = await StockLedger.lock(tx, counted.map((i) => i.productId), user.id);
    let gain = new D(0);
    let loss = new D(0);
    for (const it of counted) {
      const current = ledger.balance(it.productId).qty;
      const diff = dec(it.countedQty).minus(current);
      await tx.stockCountItem.update({ where: { id: it.id }, data: { diffQty: diff.toFixed(4), systemQty: current.toFixed(4) } });
      if (diff.isZero()) continue;
      const ref = { type: 'COUNT_ADJUSTMENT' as const, refType: 'STOCK_COUNT', refId: sc.id, reason: `ตรวจนับ ${sc.countNo}` };
      if (diff.gt(0)) {
        const avg = ledger.balance(it.productId).avg;
        await ledger.receive({ productId: it.productId, baseQty: diff, unitCost: avg, lotNo: `CNT-${sc.countNo}`, sourceType: 'COUNT' }, ref);
        gain = gain.plus(lineCost(diff, avg));
      } else {
        const res = await ledger.deduct({ productId: it.productId, baseQty: diff.neg(), expiredPolicy: 'ALLOW' }, ref);
        loss = loss.plus(lineCost(diff.neg(), res.unitCost));
      }
    }
    await tx.stockCount.update({ where: { id }, data: { status: 'POSTED', postedById: user.id, postedAt: new Date() } });
    await audit(tx, actx, 'COUNT_POST', 'stock_count', id, { after: { countNo: sc.countNo, gainValue: money(gain).toFixed(2), lossValue: money(loss).toFixed(2) } });
    return { gainValue: money(gain).toFixed(2), lossValue: money(loss).toFixed(2) };
  });
}

/** ตรวจความสอดคล้อง: ยอดคงเหลือ = ผลรวมล็อต = ผลรวม stock_movements */
export async function inventoryIntegrityCheck() {
  return prisma.$queryRaw<{ product_id: string; balance_qty: string; lots_qty: string; movements_qty: string }[]>`
    SELECT b.product_id, b.qty_on_hand::text AS balance_qty,
      COALESCE((SELECT SUM(qty_remaining) FROM stock_lots l WHERE l.product_id = b.product_id), 0)::text AS lots_qty,
      COALESCE((SELECT SUM(qty_change) FROM stock_movements m WHERE m.product_id = b.product_id), 0)::text AS movements_qty
    FROM inventory_balances b
    WHERE b.qty_on_hand <> COALESCE((SELECT SUM(qty_remaining) FROM stock_lots l WHERE l.product_id = b.product_id), 0)
       OR b.qty_on_hand <> COALESCE((SELECT SUM(qty_change) FROM stock_movements m WHERE m.product_id = b.product_id), 0)`;
}
