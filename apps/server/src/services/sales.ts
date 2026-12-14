import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { D, dec, money, quoteCart, sum } from '@grocery-pos/shared';
import { prisma, Tx, withTx } from '../db';
import { AuthUser } from '../middleware/auth';
import { conflict, forbidden, notFound, badRequest } from '../lib/errors';
import { dateStr, moneyStr, optionalText, qtyStr, uuid } from '../lib/validate';
import { nextDocNo } from '../lib/sequence';
import { audit, AuditCtx } from '../lib/audit';
import { addDays, bangkokToday, dateOnly } from '../lib/dates';
import { getSetting } from '../lib/settings';
import { StockLedger, lineCost } from './inventory';
import { loadActivePromotions, loadPricingUnits } from './pricing';
import { addCashMovement, getOpenSessionLocked } from './cash';

export const saleLineSchema = z.object({
  productUnitId: uuid(),
  qty: qtyStr(),
  overrideUnitPrice: moneyStr().nullable().optional(),
  manualDiscount: moneyStr().nullable().optional(),
});

export const createSaleSchema = z.object({
  idempotencyKey: z.string().min(8).max(100),
  customerId: uuid().nullable().optional(),
  priceTier: z.enum(['RETAIL', 'WHOLESALE']).optional(),
  lines: z.array(saleLineSchema).min(1, 'ต้องมีสินค้าอย่างน้อย 1 รายการ').max(300),
  billDiscount: moneyStr().optional(),
  cashTendered: moneyStr().optional(),
  transfers: z
    .array(
      z.object({
        amount: moneyStr({ positive: true }),
        reference: optionalText(100),
        verified: z.literal(true, { errorMap: () => ({ message: 'ต้องตรวจสลิปและกดยืนยันการรับโอนก่อน' }) }),
      }),
    )
    .max(5)
    .default([]),
  allowCredit: z.boolean().default(false),
  creditDueDate: dateStr().optional(),
  expectedTotal: moneyStr().optional(),
  note: optionalText(300),
  clientCreatedAt: z.string().datetime().optional(),
  source: z.enum(['ONLINE', 'OFFLINE_SYNC']).default('ONLINE'),
  deviceId: z.string().max(100).optional(),
});
export type CreateSaleInput = z.infer<typeof createSaleSchema>;

export const saleInclude = {
  items: { orderBy: { lineNo: 'asc' }, include: { allocations: { orderBy: [{ lot: { expDate: 'asc' } }, { lot: { receivedAt: 'asc' } }], include: { lot: { select: { lotNo: true, expDate: true } } } } } },
  payments: true,
  customer: true,
  receivable: true,
  cashSession: { select: { sessionNo: true } },
  returns: { include: { items: true, refunds: true } },
} satisfies Prisma.SaleInclude;

export async function getSale(id: string) {
  const sale = await prisma.sale.findUnique({ where: { id }, include: saleInclude });
  if (!sale) throw notFound('ไม่พบบิลขาย');
  const cashier = await prisma.user.findUnique({ where: { id: sale.cashierId }, select: { fullName: true } });
  return { ...sale, cashierName: cashier?.fullName ?? '' };
}

/** ส่งผลลัพธ์โดยตัดข้อมูลต้นทุนออกหากผู้ใช้ไม่มีสิทธิ์ดูต้นทุน */
export function redactCost<T extends { totalCost?: unknown; items?: { unitCostSnapshot?: unknown; costTotal?: unknown }[] }>(sale: T, canSeeCost: boolean): T {
  if (canSeeCost) return sale;
  const s = { ...sale } as Record<string, unknown>;
  delete s.totalCost;
  s.items = (sale.items ?? []).map((i) => {
    const c = { ...i } as Record<string, unknown>;
    delete c.unitCostSnapshot;
    delete c.costTotal;
    delete c.allocations;
    return c;
  });
  return s as T;
}

async function logSync(input: CreateSaleInput, user: AuthUser, status: string, ref: string | null, error: string | null) {
  if (input.source !== 'OFFLINE_SYNC') return;
  await prisma.syncQueue.create({
    data: { idempotencyKey: input.idempotencyKey, type: 'SALE', status, deviceId: input.deviceId ?? null, userId: user.id, resultRefId: ref, error },
  });
}

/**
 * บันทึกการขายแบบ Atomic ใน transaction เดียว:
 * สร้างบิล → รายการสินค้า → ต้นทุน ณ เวลาขาย → ตัดสต็อก FEFO → stock movement → การชำระเงิน → ลูกหนี้ → commit
 * ส่ง idempotencyKey เดิมซ้ำจะได้บิลเดิมกลับไป (ไม่สร้างบิลซ้ำ)
 */
export async function createSale(input: CreateSaleInput, user: AuthUser, actx: AuditCtx) {
  const existing = await prisma.sale.findUnique({ where: { idempotencyKey: input.idempotencyKey }, select: { id: true } });
  if (existing) {
    await logSync(input, user, 'DUPLICATE', existing.id, null);
    return { sale: await getSale(existing.id), duplicate: true, warnings: [] as string[] };
  }

  const hasOverride = input.lines.some((l) => l.overrideUnitPrice !== undefined && l.overrideUnitPrice !== null);
  const hasDiscount = input.lines.some((l) => dec(l.manualDiscount ?? 0).gt(0)) || dec(input.billDiscount ?? 0).gt(0);
  if (hasOverride && !user.permissions.has('pos.price_override')) throw forbidden('คุณไม่มีสิทธิ์แก้ไขราคาขาย');
  if (hasDiscount && !user.permissions.has('pos.discount')) throw forbidden('คุณไม่มีสิทธิ์ให้ส่วนลด');

  const warnings: string[] = [];
  try {
    const saleId = await withTx(async (tx) => {
      const session = await getOpenSessionLocked(tx, true);

      let customer: { id: string; type: 'RETAIL' | 'WHOLESALE'; creditLimit: Prisma.Decimal; creditDays: number; isActive: boolean; name: string } | null = null;
      if (input.customerId) {
        const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM customers WHERE id = ${input.customerId}::uuid AND deleted_at IS NULL FOR UPDATE`;
        if (!rows.length) throw notFound('ไม่พบลูกค้า');
        customer = await tx.customer.findUniqueOrThrow({ where: { id: input.customerId } });
        if (!customer.isActive) throw conflict('ลูกค้ารายนี้ถูกปิดใช้งาน', 'CUSTOMER_INACTIVE');
      }
      const tier = input.priceTier ?? customer?.type ?? 'RETAIL';

      const units = await loadPricingUnits(tx, input.lines.map((l) => l.productUnitId));
      for (const l of input.lines) {
        const u = units.get(l.productUnitId);
        if (!u) throw notFound('ไม่พบสินค้าในบิล');
        if (!u.isActive) throw conflict(`สินค้า "${u.productName}" ถูกปิดการขาย`, 'PRODUCT_INACTIVE');
      }
      const promotions = await loadActivePromotions(tx);
      const quote = quoteCart({ lines: input.lines, tier, billDiscount: input.billDiscount }, units, promotions);
      if (input.expectedTotal !== undefined && !dec(input.expectedTotal).eq(dec(quote.total))) {
        throw conflict(`ยอดรวมเปลี่ยนไป (ที่หน้าจอ ${input.expectedTotal} / ปัจจุบัน ${quote.total}) กรุณาตรวจสอบราคาอีกครั้ง`, 'PRICE_CHANGED', { quote });
      }

      // ── การชำระเงิน ──
      const total = dec(quote.total);
      const transferTotal = money(sum(input.transfers.map((t) => t.amount)));
      if (transferTotal.gt(total)) throw badRequest('ยอดโอนเกินยอดที่ต้องชำระ');
      const tendered = money(input.cashTendered ?? 0);
      const cashApplied = D.min(tendered, total.minus(transferTotal));
      const change = money(tendered.minus(cashApplied));
      const creditAmount = money(total.minus(transferTotal).minus(cashApplied));
      if (creditAmount.gt(0)) {
        if (!input.allowCredit) throw badRequest(`ชำระเงินยังไม่ครบ ขาดอีก ${creditAmount.toFixed(2)} บาท`);
        if (!customer) throw badRequest('การขายเชื่อต้องเลือกลูกค้า');
        const outstanding = await tx.receivable.aggregate({ where: { customerId: customer.id, status: 'OPEN' }, _sum: { balance: true } });
        const after = dec(outstanding._sum.balance).plus(creditAmount);
        if (after.gt(dec(customer.creditLimit))) {
          throw conflict(
            `เกินวงเงินเครดิตของลูกค้า (วงเงิน ${dec(customer.creditLimit).toFixed(2)} / หนี้หลังขาย ${after.toFixed(2)})`,
            'CREDIT_LIMIT_EXCEEDED',
          );
        }
      }

      const inv = await getSetting('inventory', tx);
      const ledger = await StockLedger.lock(tx, quote.lines.map((l) => l.productId), user.id);
      const id = crypto.randomUUID();
      const now = new Date();
      const saleNo = await nextDocNo(tx, 'S', now);

      const itemsData: Prisma.SaleItemCreateWithoutSaleInput[] = [];
      let totalCost = new D(0);
      for (const [i, l] of quote.lines.entries()) {
        const u = units.get(l.productUnitId)!;
        const res = await ledger.deduct(
          {
            productId: l.productId,
            baseQty: dec(l.baseQty),
            expiredPolicy: inv.expiredSalePolicy === 'BLOCK' ? 'BLOCK' : 'ALLOW',
            productName: u.productName,
          },
          { type: 'SALE', refType: 'SALE', refId: id },
        );
        if (res.usedExpired) warnings.push(`ขายสินค้า "${u.productName}" ที่หมดอายุแล้ว`);
        const cost = lineCost(dec(l.baseQty), res.unitCost);
        totalCost = totalCost.plus(cost);
        itemsData.push({
          lineNo: i + 1,
          product: { connect: { id: l.productId } },
          productUnit: { connect: { id: l.productUnitId } },
          productName: u.productName,
          unitName: u.unitName,
          qty: l.qty,
          factor: l.factor,
          baseQty: l.baseQty,
          listPrice: l.listPrice,
          unitPrice: l.unitPrice,
          priceOverridden: l.priceOverridden,
          promotionId: l.promotionId,
          promotionName: l.promotionName,
          promoDiscount: l.promoDiscount,
          manualDiscount: l.manualDiscount,
          lineDiscount: l.lineDiscount,
          lineTotal: l.lineTotal,
          billDiscountShare: l.billDiscountShare,
          netAmount: l.netAmount,
          unitCostSnapshot: res.unitCost.toFixed(6),
          costTotal: cost.toFixed(2),
          allocations: {
            create: res.allocations.map((a) => ({ lot: { connect: { id: a.lotId } }, baseQty: a.baseQty.toFixed(4) })),
          },
        });
      }

      await tx.sale.create({
        data: {
          id,
          saleNo,
          idempotencyKey: input.idempotencyKey,
          customer: customer ? { connect: { id: customer.id } } : undefined,
          priceTier: tier,
          cashierId: user.id,
          cashSession: { connect: { id: session.id } },
          subtotal: quote.subtotal,
          lineDiscountTotal: quote.lineDiscountTotal,
          billDiscount: quote.billDiscount,
          total: quote.total,
          totalCost: money(totalCost).toFixed(2),
          paidAmount: money(transferTotal.plus(cashApplied)).toFixed(2),
          creditAmount: creditAmount.toFixed(2),
          cashTendered: tendered.toFixed(2),
          changeAmount: change.toFixed(2),
          note: input.note,
          source: input.source,
          clientCreatedAt: input.clientCreatedAt ? new Date(input.clientCreatedAt) : null,
          soldAt: now,
          items: { create: itemsData },
        },
      });

      if (cashApplied.gt(0)) {
        await tx.payment.create({
          data: { kind: 'SALE', method: 'CASH', amount: cashApplied.toFixed(2), saleId: id, customerId: customer?.id, cashSessionId: session.id, receivedById: user.id },
        });
        await addCashMovement(tx, { sessionId: session.id, type: 'CASH_SALE', amount: cashApplied, refType: 'SALE', refId: id, userId: user.id });
      }
      for (const t of input.transfers) {
        await tx.payment.create({
          data: {
            kind: 'SALE', method: 'TRANSFER', amount: money(t.amount).toFixed(2), saleId: id, customerId: customer?.id,
            reference: t.reference, cashSessionId: session.id, receivedById: user.id, verifiedById: user.id, verifiedAt: now,
          },
        });
      }
      if (creditAmount.gt(0) && customer) {
        const due = input.creditDueDate ?? addDays(bangkokToday(now), customer.creditDays ?? inv.defaultCreditDays);
        const rec = await tx.receivable.create({
          data: { customerId: customer.id, saleId: id, originalAmount: creditAmount.toFixed(2), balance: creditAmount.toFixed(2), dueDate: dateOnly(due) },
        });
        await tx.receivableTransaction.create({
          data: { receivableId: rec.id, type: 'CHARGE', amount: creditAmount.toFixed(2), balanceAfter: creditAmount.toFixed(2), userId: user.id, note: `ขายเชื่อ ${saleNo}` },
        });
      }
      await audit(tx, actx, 'SALE_CREATE', 'sale', id, { after: { saleNo, total: quote.total, credit: creditAmount.toFixed(2), source: input.source } });
      return id;
    });
    await logSync(input, user, 'SUCCESS', saleId, null);
    return { sale: await getSale(saleId), duplicate: false, warnings };
  } catch (e) {
    // คำขอซ้ำที่เข้ามาพร้อมกัน: อีกคำขอบันทึกสำเร็จไปก่อน → คืนบิลเดิม
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      const again = await prisma.sale.findUnique({ where: { idempotencyKey: input.idempotencyKey }, select: { id: true } });
      if (again) {
        await logSync(input, user, 'DUPLICATE', again.id, null);
        return { sale: await getSale(again.id), duplicate: true, warnings };
      }
    }
    await logSync(input, user, 'FAILED', null, e instanceof Error ? e.message : String(e)).catch(() => {});
    throw e;
  }
}

/**
 * ยกเลิกบิล: คืนสต็อกเข้าล็อตเดิมที่ต้นทุนเดิม, ยกเลิกการรับเงิน (คืนเงินสดจากลิ้นชักกะปัจจุบัน), ยกเลิกลูกหนี้
 * ไม่ลบข้อมูลเดิม — เปลี่ยนสถานะเป็น VOIDED และบันทึกผู้ยกเลิก/เหตุผล
 */
export async function voidSale(saleId: string, reason: string, user: AuthUser, actx: AuditCtx) {
  await withTx(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM sales WHERE id = ${saleId}::uuid FOR UPDATE`;
    if (!rows.length) throw notFound('ไม่พบบิลขาย');
    const sale = await tx.sale.findUniqueOrThrow({
      where: { id: saleId },
      include: { items: { include: { allocations: true } }, payments: true, receivable: { include: { transactions: true } }, returns: true },
    });
    if (sale.status === 'VOIDED') throw conflict('บิลนี้ถูกยกเลิกไปแล้ว', 'ALREADY_VOIDED');
    if (sale.returns.length) throw conflict('บิลนี้มีการคืนสินค้าแล้ว ไม่สามารถยกเลิกทั้งบิลได้ ให้ใช้การคืนสินค้าแทน', 'HAS_RETURNS');
    if (sale.receivable?.transactions.some((t) => t.type === 'PAYMENT' || t.type === 'RETURN_CREDIT')) {
      throw conflict('บิลขายเชื่อนี้มีการรับชำระหนี้แล้ว ไม่สามารถยกเลิกได้', 'HAS_DEBT_PAYMENTS');
    }
    const cashPaid = sum(sale.payments.filter((p) => p.method === 'CASH' && !p.voidedAt).map((p) => p.amount));
    const session = cashPaid.gt(0) ? await getOpenSessionLocked(tx, true) : null;

    const ledger = await StockLedger.lock(tx, sale.items.map((i) => i.productId), user.id);
    for (const item of sale.items) {
      for (const a of item.allocations) {
        const qtyBack = dec(a.baseQty).minus(dec(a.returnedBaseQty));
        await ledger.restoreToLot(
          { productId: item.productId, lotId: a.lotId, baseQty: qtyBack, unitCost: dec(item.unitCostSnapshot) },
          { type: 'SALE_VOID', refType: 'SALE', refId: sale.id, reason },
        );
      }
    }
    const now = new Date();
    await tx.payment.updateMany({ where: { saleId: sale.id, voidedAt: null }, data: { voidedAt: now } });
    if (session && cashPaid.gt(0)) {
      await addCashMovement(tx, { sessionId: session.id, type: 'SALE_VOID', amount: cashPaid.neg(), refType: 'SALE', refId: sale.id, note: reason, userId: user.id });
    }
    if (sale.receivable && sale.receivable.status !== 'CANCELLED') {
      await tx.receivable.update({ where: { id: sale.receivable.id }, data: { balance: 0, status: 'CANCELLED' } });
      await tx.receivableTransaction.create({
        data: { receivableId: sale.receivable.id, type: 'VOID', amount: dec(sale.receivable.balance).neg().toFixed(2), balanceAfter: '0', userId: user.id, note: `ยกเลิกบิล: ${reason}` },
      });
    }
    await tx.sale.update({ where: { id: sale.id }, data: { status: 'VOIDED', voidedAt: now, voidedById: user.id, voidReason: reason } });
    await audit(tx, actx, 'SALE_VOID', 'sale', sale.id, { before: { status: sale.status, total: sale.total }, after: { status: 'VOIDED', reason } });
  });
  return getSale(saleId);
}
