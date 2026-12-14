import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { D, dec, money, qty as roundQty, sum } from '@grocery-pos/shared';
import { prisma, withTx } from '../db';
import { AuthUser } from '../middleware/auth';
import { badRequest, conflict, notFound } from '../lib/errors';
import { optionalText, qtyStr, uuid } from '../lib/validate';
import { nextDocNo } from '../lib/sequence';
import { audit, AuditCtx } from '../lib/audit';
import { StockLedger, lineCost } from './inventory';
import { addCashMovement, getOpenSessionLocked } from './cash';

export const createReturnSchema = z.object({
  idempotencyKey: z.string().min(8).max(100),
  saleId: uuid(),
  reason: z.string().trim().min(1, 'กรุณาระบุเหตุผล').max(300),
  refundMethod: z.enum(['CASH', 'TRANSFER']).default('CASH'),
  refundReference: optionalText(100),
  items: z
    .array(z.object({ saleItemId: uuid(), qty: qtyStr(), disposition: z.enum(['RESTOCK', 'DAMAGED']) }))
    .min(1, 'เลือกสินค้าที่จะคืนอย่างน้อย 1 รายการ'),
});

/**
 * รับคืนสินค้า (บางรายการ/บางจำนวน)
 * - มูลค่าคืน = ยอดสุทธิของบรรทัด (หลังส่วนลดและส่วนแบ่งส่วนลดท้ายบิล) ตามสัดส่วนจำนวน
 * - ต้นทุนอ้างอิง unit_cost_snapshot ของรายการขายเดิม (ไม่ใช้ต้นทุนปัจจุบัน)
 * - RESTOCK: คืนเข้าล็อตเดิมที่ถูกตัดไป / DAMAGED: บันทึกเข้าแล้วตัดเป็นของเสียทันที
 * - ถ้าบิลเดิมยังมีหนี้ค้าง: หักลดหนี้ก่อน ส่วนที่เหลือคืนเป็นเงิน
 */
export async function createReturn(input: z.infer<typeof createReturnSchema>, user: AuthUser, actx: AuditCtx) {
  const dup = await prisma.saleReturn.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
  if (dup) return { saleReturn: dup, duplicate: true };

  const ids = input.items.map((i) => i.saleItemId);
  if (new Set(ids).size !== ids.length) throw badRequest('รายการคืนซ้ำกัน');

  const result = await withTx(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM sales WHERE id = ${input.saleId}::uuid FOR UPDATE`;
    if (!locked.length) throw notFound('ไม่พบบิลขาย');
    const sale = await tx.sale.findUniqueOrThrow({
      where: { id: input.saleId },
      include: { items: { include: { allocations: { orderBy: { id: 'asc' } }, returnItems: true } }, receivable: true },
    });
    if (sale.status !== 'COMPLETED') throw conflict('บิลนี้ถูกยกเลิกแล้ว ไม่สามารถคืนสินค้าได้', 'SALE_VOIDED');

    const returnId = crypto.randomUUID();
    const ledger = await StockLedger.lock(
      tx,
      input.items.map((i) => sale.items.find((s) => s.id === i.saleItemId)?.productId ?? '').filter(Boolean),
      user.id,
    );
    const itemRows: Prisma.SaleReturnItemCreateManyInput[] = [];
    let amountTotal = new D(0);
    let costTotal = new D(0);

    for (const ri of input.items) {
      const item = sale.items.find((s) => s.id === ri.saleItemId);
      if (!item) throw badRequest('รายการสินค้าไม่อยู่ในบิลนี้');
      const factor = dec(item.factor);
      const baseQty = roundQty(dec(ri.qty).times(factor));
      const remainingBase = dec(item.baseQty).minus(dec(item.returnedBaseQty));
      if (baseQty.gt(remainingBase)) {
        throw conflict(`คืน "${item.productName}" เกินจำนวนที่ซื้อ (คืนได้อีก ${remainingBase.div(factor).toString()} ${item.unitName})`, 'RETURN_EXCEEDS');
      }
      const prevAmount = sum(item.returnItems.map((r) => r.amount));
      const amount = baseQty.eq(remainingBase)
        ? money(dec(item.netAmount).minus(prevAmount)) // คืนครบ: ใช้ยอดที่เหลือทั้งหมดเพื่อกันเศษสตางค์
        : money(dec(item.netAmount).times(baseQty).div(dec(item.baseQty)));
      const cost = lineCost(baseQty, dec(item.unitCostSnapshot));
      amountTotal = amountTotal.plus(amount);
      costTotal = costTotal.plus(cost);

      if (ri.disposition === 'RESTOCK') {
        let left = baseQty;
        for (const a of item.allocations) {
          if (left.lte(0)) break;
          const avail = dec(a.baseQty).minus(dec(a.returnedBaseQty));
          const take = D.min(left, avail);
          if (take.lte(0)) continue;
          await ledger.restoreToLot(
            { productId: item.productId, lotId: a.lotId, baseQty: take, unitCost: dec(item.unitCostSnapshot) },
            { type: 'SALE_RETURN', refType: 'SALE_RETURN', refId: returnId, reason: input.reason },
          );
          await tx.saleItemLotAllocation.update({ where: { id: a.id }, data: { returnedBaseQty: dec(a.returnedBaseQty).plus(take).toFixed(4) } });
          a.returnedBaseQty = dec(a.returnedBaseQty).plus(take) as unknown as Prisma.Decimal;
          left = left.minus(take);
        }
      } else {
        await ledger.recordPassThrough(
          item.productId,
          baseQty,
          dec(item.unitCostSnapshot),
          { type: 'SALE_RETURN', refType: 'SALE_RETURN', refId: returnId, reason: input.reason },
          { type: 'DAMAGE', refType: 'SALE_RETURN', refId: returnId, reason: `ของเสียจากการรับคืน: ${input.reason}` },
        );
      }
      await tx.saleItem.update({ where: { id: item.id }, data: { returnedBaseQty: dec(item.returnedBaseQty).plus(baseQty).toFixed(4) } });
      itemRows.push({
        saleReturnId: returnId, saleItemId: item.id, qty: dec(ri.qty).toFixed(4), baseQty: baseQty.toFixed(4),
        amount: amount.toFixed(2), unitCostSnapshot: dec(item.unitCostSnapshot).toFixed(6), costTotal: cost.toFixed(2), disposition: ri.disposition,
      });
    }

    // หักหนี้ค้างก่อน
    let creditApplied = new D(0);
    if (sale.receivable && sale.receivable.status === 'OPEN' && dec(sale.receivable.balance).gt(0)) {
      creditApplied = D.min(amountTotal, dec(sale.receivable.balance));
      const newBal = dec(sale.receivable.balance).minus(creditApplied);
      await tx.receivable.update({ where: { id: sale.receivable.id }, data: { balance: newBal.toFixed(2), status: newBal.isZero() ? 'PAID' : 'OPEN' } });
      await tx.receivableTransaction.create({
        data: { receivableId: sale.receivable.id, type: 'RETURN_CREDIT', amount: creditApplied.neg().toFixed(2), balanceAfter: newBal.toFixed(2), saleReturnId: returnId, userId: user.id, note: input.reason },
      });
    }
    const refundAmount = money(amountTotal.minus(creditApplied));
    const session = refundAmount.gt(0) && input.refundMethod === 'CASH' ? await getOpenSessionLocked(tx, true) : await getOpenSessionLocked(tx, false);
    const returnNo = await nextDocNo(tx, 'R');
    await tx.saleReturn.create({
      data: {
        id: returnId, returnNo, idempotencyKey: input.idempotencyKey, saleId: sale.id, reason: input.reason,
        amount: money(amountTotal).toFixed(2), costTotal: money(costTotal).toFixed(2), creditApplied: creditApplied.toFixed(2),
        refundAmount: refundAmount.toFixed(2), userId: user.id, cashSessionId: session?.id ?? null,
      },
    });
    await tx.saleReturnItem.createMany({ data: itemRows });
    if (refundAmount.gt(0)) {
      await tx.refund.create({
        data: { saleReturnId: returnId, method: input.refundMethod, amount: refundAmount.toFixed(2), reference: input.refundReference, cashSessionId: session?.id ?? null, userId: user.id },
      });
      if (input.refundMethod === 'CASH' && session) {
        await addCashMovement(tx, { sessionId: session.id, type: 'REFUND', amount: refundAmount.neg(), refType: 'SALE_RETURN', refId: returnId, note: input.reason, userId: user.id });
      }
    }
    await audit(tx, actx, 'SALE_RETURN', 'sale_return', returnId, { after: { returnNo, saleNo: sale.saleNo, amount: amountTotal.toFixed(2), refund: refundAmount.toFixed(2) } });
    return returnId;
  });
  const saleReturn = await prisma.saleReturn.findUniqueOrThrow({ where: { id: result }, include: { items: true, refunds: true } });
  return { saleReturn, duplicate: false };
}
