import { z } from 'zod';
import { D, dec, money } from '@grocery-pos/shared';
import { prisma, withTx } from '../db';
import { AuthUser } from '../middleware/auth';
import { badRequest, conflict, notFound } from '../lib/errors';
import { moneyStr, optionalText, uuid } from '../lib/validate';
import { nextDocNo } from '../lib/sequence';
import { audit, AuditCtx } from '../lib/audit';
import { addCashMovement, getOpenSessionLocked } from './cash';

export const collectSchema = z
  .object({
    customerId: uuid(),
    amount: moneyStr({ positive: true }),
    method: z.enum(['CASH', 'TRANSFER']),
    reference: optionalText(100),
    note: optionalText(300),
    /** โอนเงิน: พนักงานต้องตรวจสลิปแล้วยืนยัน */
    verified: z.boolean().default(false),
    /** ระบุบิลที่จะตัดหนี้ (ถ้าไม่ระบุ ตัดบิลที่ครบกำหนดก่อน) */
    receivableIds: z.array(uuid()).optional(),
  })
  .refine((v) => v.method !== 'TRANSFER' || v.verified, { message: 'ต้องตรวจสลิปและยืนยันการรับโอนก่อน', path: ['verified'] });

/**
 * รับชำระหนี้ — ไม่สร้างยอดขายใหม่ (เป็นการรับเงินจากยอดขายเดิม)
 * สร้าง payment ประเภท DEBT_COLLECTION + receivable_transactions ต่อบิล + cash movement (ถ้าเป็นเงินสด)
 */
export async function collectDebt(input: z.infer<typeof collectSchema>, user: AuthUser, actx: AuditCtx) {
  const paymentId = await withTx(async (tx) => {
    const cust = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM customers WHERE id = ${input.customerId}::uuid FOR UPDATE`;
    if (!cust.length) throw notFound('ไม่พบลูกค้า');
    const receivables = await tx.$queryRaw<{ id: string; balance: string; sale_id: string }[]>`
      SELECT id, balance::text, sale_id FROM receivables
      WHERE customer_id = ${input.customerId}::uuid AND status = 'OPEN' AND balance > 0
      ORDER BY due_date ASC, created_at ASC FOR UPDATE`;
    let targets = receivables;
    if (input.receivableIds?.length) {
      targets = input.receivableIds.map((id) => {
        const r = receivables.find((x) => x.id === id);
        if (!r) throw conflict('บิลหนี้ที่เลือกไม่อยู่ในสถานะค้างชำระ', 'RECEIVABLE_NOT_OPEN');
        return r;
      });
    }
    const outstanding = targets.reduce((a, r) => a.plus(dec(r.balance)), new D(0));
    const amount = money(input.amount);
    if (outstanding.isZero()) throw conflict('ลูกค้ารายนี้ไม่มีหนี้ค้างชำระ', 'NO_DEBT');
    if (amount.gt(outstanding)) throw badRequest(`ยอดชำระเกินหนี้คงค้าง (${outstanding.toFixed(2)} บาท)`);

    const session = input.method === 'CASH' ? await getOpenSessionLocked(tx, true) : await getOpenSessionLocked(tx, false);
    const receiptNo = await nextDocNo(tx, 'RC');
    const now = new Date();
    const payment = await tx.payment.create({
      data: {
        kind: 'DEBT_COLLECTION', method: input.method, amount: amount.toFixed(2), customerId: input.customerId,
        reference: input.reference, note: input.note, cashSessionId: session?.id ?? null, receivedById: user.id,
        verifiedById: input.method === 'TRANSFER' ? user.id : null, verifiedAt: input.method === 'TRANSFER' ? now : null, receiptNo,
      },
    });
    let left = amount;
    for (const r of targets) {
      if (left.lte(0)) break;
      const pay = D.min(left, dec(r.balance));
      const newBal = dec(r.balance).minus(pay);
      await tx.receivable.update({ where: { id: r.id }, data: { balance: newBal.toFixed(2), status: newBal.isZero() ? 'PAID' : 'OPEN' } });
      await tx.receivableTransaction.create({
        data: { receivableId: r.id, type: 'PAYMENT', amount: pay.neg().toFixed(2), balanceAfter: newBal.toFixed(2), paymentId: payment.id, userId: user.id, note: input.note },
      });
      left = left.minus(pay);
    }
    if (input.method === 'CASH' && session) {
      await addCashMovement(tx, { sessionId: session.id, type: 'DEBT_COLLECTION', amount, refType: 'PAYMENT', refId: payment.id, userId: user.id });
    }
    await audit(tx, actx, 'DEBT_COLLECT', 'payment', payment.id, { after: { receiptNo, customerId: input.customerId, amount: amount.toFixed(2), method: input.method } });
    return payment.id;
  });
  return getDebtReceipt(paymentId);
}

export async function getDebtReceipt(paymentId: string) {
  const p = await prisma.payment.findUnique({
    where: { id: paymentId },
    include: { customer: true, receivableTxns: { include: { receivable: { include: { sale: { select: { saleNo: true, soldAt: true } } } } } } },
  });
  if (!p || p.kind !== 'DEBT_COLLECTION') throw notFound('ไม่พบใบเสร็จรับชำระหนี้');
  const receiver = await prisma.user.findUnique({ where: { id: p.receivedById }, select: { fullName: true } });
  const outstanding = await prisma.receivable.aggregate({ where: { customerId: p.customerId!, status: 'OPEN' }, _sum: { balance: true } });
  return { ...p, receiverName: receiver?.fullName ?? '', outstandingAfter: money(dec(outstanding._sum.balance)).toFixed(2) };
}

export async function customerOutstanding(customerId: string) {
  const r = await prisma.receivable.aggregate({ where: { customerId, status: 'OPEN' }, _sum: { balance: true } });
  return money(dec(r._sum.balance)).toFixed(2);
}
