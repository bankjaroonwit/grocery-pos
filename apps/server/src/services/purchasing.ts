import { z } from 'zod';
import { D, dec, money, qty as roundQty, unitCost as roundCost, allocateProportionally, sum } from '@grocery-pos/shared';
import { prisma, withTx } from '../db';
import { AuthUser } from '../middleware/auth';
import { badRequest, conflict, notFound } from '../lib/errors';
import { dateStr, decimalStr, moneyStr, optionalText, qtyStr, uuid } from '../lib/validate';
import { nextDocNo } from '../lib/sequence';
import { audit, AuditCtx } from '../lib/audit';
import { dateOnly } from '../lib/dates';
import { getSetting } from '../lib/settings';
import { StockLedger } from './inventory';
import { addCashMovement, getOpenSessionLocked } from './cash';

// ───────── Purchase Orders ─────────
export const poSchema = z.object({
  supplierId: uuid(),
  expectedDate: dateStr().optional().nullable(),
  note: optionalText(500),
  items: z.array(z.object({ productUnitId: uuid(), qty: qtyStr(), unitCost: decimalStr({ min: 0, dp: 6 }) })).min(1),
});

export async function savePurchaseOrder(input: z.infer<typeof poSchema>, user: AuthUser, actx: AuditCtx, id?: string) {
  return withTx(async (tx) => {
    const units = await tx.productUnit.findMany({ where: { id: { in: input.items.map((i) => i.productUnitId) } } });
    const items = input.items.map((i) => {
      const u = units.find((x) => x.id === i.productUnitId);
      if (!u) throw notFound('ไม่พบหน่วยสินค้า');
      return { productId: u.productId, productUnitId: u.id, qty: i.qty, unitCost: i.unitCost, lineTotal: money(dec(i.qty).times(dec(i.unitCost))).toFixed(2) };
    });
    const subtotal = money(sum(items.map((i) => i.lineTotal))).toFixed(2);
    if (id) {
      const po = await tx.purchaseOrder.findUnique({ where: { id } });
      if (!po) throw notFound();
      if (po.status !== 'DRAFT') throw conflict('แก้ไขได้เฉพาะใบสั่งซื้อสถานะร่าง', 'PO_NOT_DRAFT');
      await tx.purchaseOrderItem.deleteMany({ where: { purchaseOrderId: id } });
      const upd = await tx.purchaseOrder.update({
        where: { id },
        data: { supplierId: input.supplierId, expectedDate: input.expectedDate ? dateOnly(input.expectedDate) : null, note: input.note, subtotal, items: { create: items } },
      });
      await audit(tx, actx, 'PO_UPDATE', 'purchase_order', id, { after: input });
      return upd;
    }
    const poNo = await nextDocNo(tx, 'PO');
    const po = await tx.purchaseOrder.create({
      data: {
        poNo, supplierId: input.supplierId, expectedDate: input.expectedDate ? dateOnly(input.expectedDate) : null,
        note: input.note, subtotal, createdById: user.id, items: { create: items },
      },
    });
    await audit(tx, actx, 'PO_CREATE', 'purchase_order', po.id, { after: { poNo, subtotal } });
    return po;
  });
}

export async function setPurchaseOrderStatus(id: string, status: 'ORDERED' | 'CANCELLED' | 'CLOSED', actx: AuditCtx) {
  return withTx(async (tx) => {
    const po = await tx.purchaseOrder.findUnique({ where: { id } });
    if (!po) throw notFound();
    const allowed: Record<string, string[]> = { ORDERED: ['DRAFT'], CANCELLED: ['DRAFT', 'ORDERED'], CLOSED: ['ORDERED', 'PARTIAL'] };
    if (!allowed[status].includes(po.status)) throw conflict(`เปลี่ยนสถานะจาก ${po.status} เป็น ${status} ไม่ได้`, 'INVALID_STATUS');
    const upd = await tx.purchaseOrder.update({ where: { id }, data: { status } });
    await audit(tx, actx, 'PO_STATUS', 'purchase_order', id, { before: { status: po.status }, after: { status } });
    return upd;
  });
}

// ───────── Goods Receipts ─────────
export const grSchema = z.object({
  supplierId: uuid(),
  purchaseOrderId: uuid().optional().nullable(),
  invoiceNo: optionalText(100),
  dueDate: dateStr().optional().nullable(),
  discountAmount: moneyStr().default('0'),
  freightAmount: moneyStr().default('0'),
  otherCostAmount: moneyStr().default('0'),
  vatAmount: moneyStr().default('0'),
  note: optionalText(500),
  items: z
    .array(
      z.object({
        purchaseOrderItemId: uuid().optional().nullable(),
        productUnitId: uuid(),
        qty: qtyStr(),
        unitCost: decimalStr({ min: 0, dp: 6 }),
        lineDiscount: moneyStr().default('0'),
        lotNo: optionalText(100),
        mfgDate: dateStr().optional().nullable(),
        expDate: dateStr().optional().nullable(),
      }),
    )
    .min(1, 'ต้องมีสินค้าอย่างน้อย 1 รายการ'),
});

export async function saveGoodsReceipt(input: z.infer<typeof grSchema>, user: AuthUser, actx: AuditCtx, id?: string) {
  return withTx(async (tx) => {
    const units = await tx.productUnit.findMany({ where: { id: { in: input.items.map((i) => i.productUnitId) } }, include: { product: true } });
    const items = input.items.map((i) => {
      const u = units.find((x) => x.id === i.productUnitId);
      if (!u) throw notFound('ไม่พบหน่วยสินค้า');
      if (u.product.trackExpiry && !i.expDate) throw badRequest(`สินค้า "${u.product.name}" ต้องระบุวันหมดอายุ`);
      const gross = dec(i.qty).times(dec(i.unitCost));
      if (dec(i.lineDiscount).gt(gross)) throw badRequest('ส่วนลดรายการเกินมูลค่าสินค้า');
      return {
        purchaseOrderItemId: i.purchaseOrderItemId ?? null,
        productId: u.productId,
        productUnitId: u.id,
        qty: i.qty,
        factor: u.factor.toString(),
        baseQty: roundQty(dec(i.qty).times(u.factor.toString())).toFixed(4),
        unitCost: i.unitCost,
        lineDiscount: i.lineDiscount,
        lineTotal: money(gross.minus(dec(i.lineDiscount))).toFixed(2),
        lotNo: i.lotNo,
        mfgDate: i.mfgDate ? dateOnly(i.mfgDate) : null,
        expDate: i.expDate ? dateOnly(i.expDate) : null,
      };
    });
    const subtotal = money(sum(items.map((i) => i.lineTotal)));
    if (dec(input.discountAmount).gt(subtotal)) throw badRequest('ส่วนลดท้ายบิลเกินมูลค่าสินค้า');
    const total = money(subtotal.minus(dec(input.discountAmount)).plus(dec(input.freightAmount)).plus(dec(input.otherCostAmount)).plus(dec(input.vatAmount)));
    const head = {
      supplierId: input.supplierId,
      purchaseOrderId: input.purchaseOrderId ?? null,
      invoiceNo: input.invoiceNo,
      dueDate: input.dueDate ? dateOnly(input.dueDate) : null,
      subtotal: subtotal.toFixed(2),
      discountAmount: input.discountAmount,
      freightAmount: input.freightAmount,
      otherCostAmount: input.otherCostAmount,
      vatAmount: input.vatAmount,
      totalAmount: total.toFixed(2),
      note: input.note,
    };
    if (id) {
      const gr = await tx.goodsReceipt.findUnique({ where: { id } });
      if (!gr) throw notFound();
      if (gr.status !== 'DRAFT') throw conflict('แก้ไขได้เฉพาะใบรับสินค้าสถานะร่าง', 'GR_NOT_DRAFT');
      await tx.goodsReceiptItem.deleteMany({ where: { goodsReceiptId: id } });
      return tx.goodsReceipt.update({ where: { id }, data: { ...head, items: { create: items } } });
    }
    const grNo = await nextDocNo(tx, 'GR');
    const gr = await tx.goodsReceipt.create({ data: { ...head, grNo, createdById: user.id, items: { create: items } } });
    await audit(tx, actx, 'GR_CREATE', 'goods_receipt', gr.id, { after: { grNo, total: total.toFixed(2) } });
    return gr;
  });
}

/**
 * ยืนยันรับสินค้าเข้า (POST) — จุดเดียวที่คำนวณต้นทุนถัวเฉลี่ยจากการซื้อ
 * ต้นทุนรับเข้า (landed cost) ต่อบรรทัด = (จำนวน×ราคา − ส่วนลดรายการ) + ส่วนแบ่ง[ค่าขนส่ง + ค่าใช้จ่ายอื่น − ส่วนลดท้ายบิล (+ VAT ถ้าร้านไม่ได้จด VAT)]
 * ส่วนแบ่งกระจายตามสัดส่วนมูลค่าบรรทัด / ต้นทุนต่อหน่วยฐาน = landed ÷ จำนวนหน่วยฐาน
 */
export async function postGoodsReceipt(id: string, user: AuthUser, actx: AuditCtx) {
  await withTx(async (tx) => {
    const lockedRows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM goods_receipts WHERE id = ${id}::uuid FOR UPDATE`;
    if (!lockedRows.length) throw notFound('ไม่พบใบรับสินค้า');
    const gr = await tx.goodsReceipt.findUniqueOrThrow({ where: { id }, include: { items: { orderBy: { id: 'asc' } } } });
    if (gr.status !== 'DRAFT') throw conflict('ใบรับสินค้านี้ยืนยันไปแล้ว', 'GR_NOT_DRAFT');

    const tax = await getSetting('tax', tx);
    const vatInCost = !tax.vatRegistered; // ร้านที่ไม่ได้จด VAT ขอคืนภาษีซื้อไม่ได้ → VAT เป็นต้นทุน
    const extra = dec(gr.freightAmount).plus(dec(gr.otherCostAmount)).minus(dec(gr.discountAmount)).plus(vatInCost ? dec(gr.vatAmount) : 0);
    const shares = allocateProportionally(extra, gr.items.map((i) => i.lineTotal));

    // ตรวจ PO: รับเกินจำนวนสั่งไม่ได้ / รับบางส่วนได้
    if (gr.purchaseOrderId) {
      const po = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: gr.purchaseOrderId }, include: { items: true } });
      if (!['ORDERED', 'PARTIAL', 'DRAFT'].includes(po.status)) throw conflict('ใบสั่งซื้อนี้ปิดหรือยกเลิกแล้ว', 'PO_CLOSED');
      for (const it of gr.items) {
        if (!it.purchaseOrderItemId) continue;
        const poi = po.items.find((p) => p.id === it.purchaseOrderItemId);
        if (!poi) throw badRequest('รายการไม่อยู่ในใบสั่งซื้อ');
        const newReceived = dec(poi.receivedQty).plus(dec(it.qty).times(dec(it.factor)).div(dec((await tx.productUnit.findUniqueOrThrow({ where: { id: poi.productUnitId } })).factor)));
        if (newReceived.gt(dec(poi.qty))) throw conflict('รับสินค้าเกินจำนวนในใบสั่งซื้อ', 'OVER_RECEIPT');
        await tx.purchaseOrderItem.update({ where: { id: poi.id }, data: { receivedQty: newReceived.toFixed(4) } });
        poi.receivedQty = newReceived as never;
      }
      const all = await tx.purchaseOrderItem.findMany({ where: { purchaseOrderId: po.id } });
      const complete = all.every((p) => dec(p.receivedQty).gte(dec(p.qty)));
      await tx.purchaseOrder.update({ where: { id: po.id }, data: { status: complete ? 'RECEIVED' : 'PARTIAL' } });
    }

    const ledger = await StockLedger.lock(tx, gr.items.map((i) => i.productId), user.id);
    for (const [idx, it] of gr.items.entries()) {
      const landedTotal = dec(it.lineTotal).plus(shares[idx]);
      if (landedTotal.lt(0)) throw badRequest('ส่วนลดทำให้ต้นทุนติดลบ');
      const landedUnit = roundCost(landedTotal.div(dec(it.baseQty)));
      await tx.goodsReceiptItem.update({ where: { id: it.id }, data: { allocatedCost: money(shares[idx]).toFixed(2), landedUnitCost: landedUnit.toFixed(6) } });
      await ledger.receive(
        {
          productId: it.productId, baseQty: dec(it.baseQty), unitCost: landedUnit, lotNo: it.lotNo || `${gr.grNo}-${idx + 1}`,
          mfgDate: it.mfgDate?.toISOString().slice(0, 10), expDate: it.expDate?.toISOString().slice(0, 10),
          sourceType: 'GR', goodsReceiptItemId: it.id,
        },
        { type: 'PURCHASE_RECEIPT', refType: 'GOODS_RECEIPT', refId: gr.id },
      );
    }
    await tx.goodsReceipt.update({ where: { id }, data: { status: 'POSTED', postedById: user.id, postedAt: new Date(), vatIncludedInCost: vatInCost } });
    await tx.supplierInvoice.create({
      data: { supplierId: gr.supplierId, goodsReceiptId: gr.id, invoiceNo: gr.invoiceNo, dueDate: gr.dueDate, totalAmount: gr.totalAmount },
    });
    await audit(tx, actx, 'GR_POST', 'goods_receipt', gr.id, { after: { grNo: gr.grNo, total: gr.totalAmount } });
  });
  return prisma.goodsReceipt.findUniqueOrThrow({ where: { id }, include: { items: true, invoice: true } });
}

// ───────── Supplier payments ─────────
export const supplierPaymentSchema = z.object({
  supplierInvoiceId: uuid(),
  amount: moneyStr({ positive: true }),
  method: z.enum(['CASH', 'TRANSFER']),
  fromCashDrawer: z.boolean().default(false),
  reference: optionalText(100),
  note: optionalText(300),
});

export async function paySupplier(input: z.infer<typeof supplierPaymentSchema>, user: AuthUser, actx: AuditCtx) {
  return withTx(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM supplier_invoices WHERE id = ${input.supplierInvoiceId}::uuid FOR UPDATE`;
    if (!rows.length) throw notFound('ไม่พบใบแจ้งหนี้ผู้จำหน่าย');
    const inv = await tx.supplierInvoice.findUniqueOrThrow({ where: { id: input.supplierInvoiceId } });
    if (inv.status === 'CANCELLED' || inv.status === 'PAID') throw conflict('ใบแจ้งหนี้นี้ชำระครบหรือถูกยกเลิกแล้ว', 'INVOICE_CLOSED');
    const balance = dec(inv.totalAmount).minus(dec(inv.paidAmount));
    const amount = money(input.amount);
    if (amount.gt(balance)) throw badRequest(`ยอดจ่ายเกินยอดค้าง (${balance.toFixed(2)} บาท)`);
    const fromDrawer = input.method === 'CASH' && input.fromCashDrawer;
    const session = fromDrawer ? await getOpenSessionLocked(tx, true) : null;
    const pay = await tx.supplierPayment.create({
      data: {
        supplierId: inv.supplierId, supplierInvoiceId: inv.id, amount: amount.toFixed(2), method: input.method,
        fromCashDrawer: fromDrawer, cashSessionId: session?.id ?? null, reference: input.reference, note: input.note, userId: user.id,
      },
    });
    const paid = dec(inv.paidAmount).plus(amount);
    await tx.supplierInvoice.update({ where: { id: inv.id }, data: { paidAmount: paid.toFixed(2), status: paid.gte(dec(inv.totalAmount)) ? 'PAID' : 'PARTIAL' } });
    if (session) {
      await addCashMovement(tx, { sessionId: session.id, type: 'SUPPLIER_PAYMENT', amount: amount.neg(), refType: 'SUPPLIER_PAYMENT', refId: pay.id, userId: user.id });
    }
    await audit(tx, actx, 'SUPPLIER_PAY', 'supplier_payment', pay.id, { after: { invoice: inv.id, amount: amount.toFixed(2) } });
    return pay;
  });
}

export const supplierBalance = async (supplierId: string) => {
  const r = await prisma.supplierInvoice.aggregate({
    where: { supplierId, status: { in: ['OPEN', 'PARTIAL'] } },
    _sum: { totalAmount: true, paidAmount: true },
  });
  return money(dec(r._sum.totalAmount).minus(dec(r._sum.paidAmount))).toFixed(2);
};

export { D };
