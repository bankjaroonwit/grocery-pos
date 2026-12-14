import fs from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { dec, findOverlappingPromotions, money } from '@grocery-pos/shared';
import { prisma, withTx } from '../db';
import { config } from '../config';
import { dateStr, decimalStr, moneyStr, optionalText, parse, paginationQuery, uuid } from '../lib/validate';
import { badRequest, conflict, notFound } from '../lib/errors';
import { audit } from '../lib/audit';
import { nextDocNo } from '../lib/sequence';
import { dateOnly } from '../lib/dates';
import { attachmentUpload, detectExt } from '../lib/upload';
import { ctx, hasPerm, requireAuth, requirePerm } from '../middleware/auth';
import { collectDebt, collectSchema, customerOutstanding, getDebtReceipt } from '../services/receivables';
import { addCashMovement, getOpenSessionLocked, sessionSummary } from '../services/cash';
import { toPricingPromotion } from '../services/pricing';

// ═════════ Customers ═════════
export const customersRouter = Router();
customersRouter.use(requireAuth);

const customerSchema = z.object({
  code: optionalText(30),
  name: z.string().trim().min(1, 'กรุณาระบุชื่อลูกค้า').max(200),
  phone: optionalText(30),
  address: optionalText(500),
  type: z.enum(['RETAIL', 'WHOLESALE']).default('RETAIL'),
  creditLimit: moneyStr().default('0'),
  creditDays: z.number().int().min(0).max(365).default(30),
  note: optionalText(500),
  isActive: z.boolean().default(true),
});

customersRouter.get('/', requirePerm('customers.view', 'pos.sell'), async (req, res) => {
  const q = parse(paginationQuery.extend({ status: z.enum(['active', 'all']).default('active') }), req.query);
  const where: Prisma.CustomerWhereInput = {
    deletedAt: null,
    ...(q.status === 'active' ? { isActive: true } : {}),
    ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { phone: { contains: q.q } }, { code: { contains: q.q, mode: 'insensitive' } }] } : {}),
  };
  const [total, items] = await Promise.all([
    prisma.customer.count({ where }),
    prisma.customer.findMany({ where, orderBy: { name: 'asc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
  ]);
  const balances = await prisma.receivable.groupBy({ by: ['customerId'], where: { customerId: { in: items.map((c) => c.id) }, status: 'OPEN' }, _sum: { balance: true } });
  const canSeeDebt = hasPerm(req, 'receivables.view');
  res.json({
    total,
    items: items.map((c) => ({ ...c, outstanding: canSeeDebt ? money(dec(balances.find((b) => b.customerId === c.id)?._sum.balance)).toFixed(2) : undefined })),
  });
});

customersRouter.get('/:id', requirePerm('customers.view'), async (req, res) => {
  const id = parse(uuid(), req.params.id);
  const c = await prisma.customer.findUnique({ where: { id } });
  if (!c || c.deletedAt) throw notFound('ไม่พบลูกค้า');
  const [sales, receivables, payments] = await Promise.all([
    prisma.sale.findMany({ where: { customerId: id }, orderBy: { soldAt: 'desc' }, take: 100, select: { id: true, saleNo: true, soldAt: true, total: true, creditAmount: true, status: true } }),
    hasPerm(req, 'receivables.view')
      ? prisma.receivable.findMany({ where: { customerId: id }, orderBy: { createdAt: 'desc' }, include: { sale: { select: { saleNo: true, soldAt: true } }, transactions: { orderBy: { createdAt: 'asc' } } } })
      : [],
    hasPerm(req, 'receivables.view') ? prisma.payment.findMany({ where: { customerId: id, kind: 'DEBT_COLLECTION' }, orderBy: { createdAt: 'desc' } }) : [],
  ]);
  res.json({ ...c, outstanding: hasPerm(req, 'receivables.view') ? await customerOutstanding(id) : undefined, sales, receivables, payments });
});

customersRouter.post('/', requirePerm('customers.manage'), async (req, res) => {
  const data = parse(customerSchema, req.body);
  const c = await prisma.customer.create({ data });
  await audit(prisma, ctx(req), 'CUSTOMER_CREATE', 'customer', c.id, { after: data });
  res.status(201).json(c);
});

customersRouter.put('/:id', requirePerm('customers.manage'), async (req, res) => {
  const id = parse(uuid(), req.params.id);
  const data = parse(customerSchema, req.body);
  const before = await prisma.customer.findUnique({ where: { id } });
  if (!before) throw notFound();
  const c = await prisma.customer.update({ where: { id }, data });
  await audit(prisma, ctx(req), 'CUSTOMER_UPDATE', 'customer', id, { before, after: data });
  res.json(c);
});

// ═════════ Receivables ═════════
export const receivablesRouter = Router();
receivablesRouter.use(requireAuth);

receivablesRouter.get('/', requirePerm('receivables.view'), async (req, res) => {
  const q = parse(paginationQuery.extend({ status: z.enum(['OPEN', 'PAID', 'CANCELLED', 'ALL']).default('OPEN'), overdue: z.enum(['true', 'false']).optional(), customerId: uuid().optional() }), req.query);
  const where: Prisma.ReceivableWhereInput = {
    ...(q.status !== 'ALL' ? { status: q.status } : {}),
    ...(q.customerId ? { customerId: q.customerId } : {}),
    ...(q.overdue === 'true' ? { dueDate: { lt: dateOnly(new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10)) } } : {}),
    ...(q.q ? { OR: [{ customer: { name: { contains: q.q, mode: 'insensitive' } } }, { sale: { saleNo: { contains: q.q } } }] } : {}),
  };
  const [total, items, sumAll] = await Promise.all([
    prisma.receivable.count({ where }),
    prisma.receivable.findMany({
      where, orderBy: { dueDate: 'asc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize,
      include: { customer: { select: { id: true, name: true, phone: true } }, sale: { select: { id: true, saleNo: true, soldAt: true } } },
    }),
    prisma.receivable.aggregate({ where, _sum: { balance: true } }),
  ]);
  res.json({ total, items, totalBalance: money(dec(sumAll._sum.balance)).toFixed(2) });
});

receivablesRouter.post('/collect', requirePerm('receivables.collect'), async (req, res) => {
  res.status(201).json(await collectDebt(parse(collectSchema, req.body), req.user!, ctx(req)));
});

receivablesRouter.get('/receipts/:paymentId', requirePerm('receivables.view'), async (req, res) => {
  res.json(await getDebtReceipt(parse(uuid(), req.params.paymentId)));
});

// ═════════ Cash sessions ═════════
export const cashRouter = Router();
cashRouter.use(requireAuth);

cashRouter.get('/current', requirePerm('cash.operate', 'pos.sell'), async (_req, res) => {
  const s = await prisma.cashSession.findFirst({ where: { status: 'OPEN' } });
  if (!s) return res.json(null);
  const summary = await withTx((tx) => sessionSummary(tx, s.id));
  const opener = await prisma.user.findUnique({ where: { id: s.openedById }, select: { fullName: true } });
  res.json({ ...s, openedByName: opener?.fullName, summary });
});

cashRouter.post('/open', requirePerm('cash.operate'), async (req, res) => {
  const body = parse(z.object({ openingFloat: moneyStr(), note: optionalText(300) }), req.body);
  const s = await withTx(async (tx) => {
    const open = await tx.cashSession.findFirst({ where: { status: 'OPEN' } });
    if (open) throw conflict('มีกะที่เปิดอยู่แล้ว', 'SESSION_ALREADY_OPEN');
    const sessionNo = await nextDocNo(tx, 'CS');
    const created = await tx.cashSession.create({ data: { sessionNo, openedById: req.user!.id, openingFloat: body.openingFloat, note: body.note } });
    await addCashMovement(tx, { sessionId: created.id, type: 'OPENING_FLOAT', amount: dec(body.openingFloat), userId: req.user!.id, note: 'เงินทอนตั้งต้น' });
    await audit(tx, ctx(req), 'CASH_OPEN', 'cash_session', created.id, { after: { sessionNo, openingFloat: body.openingFloat } });
    return created;
  });
  res.status(201).json(s);
});

cashRouter.post('/movement', requirePerm('cash.operate'), async (req, res) => {
  const body = parse(z.object({ type: z.enum(['PAY_IN', 'PAY_OUT']), amount: moneyStr({ positive: true }), note: z.string().trim().min(1, 'กรุณาระบุเหตุผล').max(300) }), req.body);
  await withTx(async (tx) => {
    const s = await getOpenSessionLocked(tx, true);
    const amt = body.type === 'PAY_IN' ? dec(body.amount) : dec(body.amount).neg();
    if (body.type === 'PAY_OUT') {
      const sum = await sessionSummary(tx, s.id);
      if (dec(sum.expectedCash).lt(dec(body.amount))) throw conflict('เงินสดในลิ้นชักไม่พอ', 'INSUFFICIENT_CASH');
    }
    await addCashMovement(tx, { sessionId: s.id, type: body.type, amount: amt, note: body.note, userId: req.user!.id });
    await audit(tx, ctx(req), `CASH_${body.type}`, 'cash_session', s.id, { after: body });
  });
  res.json({ ok: true });
});

cashRouter.post('/close', requirePerm('cash.operate'), async (req, res) => {
  const body = parse(z.object({ countedCash: moneyStr(), note: optionalText(300) }), req.body);
  const result = await withTx(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM cash_sessions WHERE status = 'OPEN' FOR UPDATE`;
    if (!rows.length) throw conflict('ไม่มีกะที่เปิดอยู่', 'NO_OPEN_SESSION');
    const id = rows[0].id;
    const sum = await sessionSummary(tx, id);
    const diff = money(dec(body.countedCash).minus(dec(sum.expectedCash)));
    const s = await tx.cashSession.update({
      where: { id },
      data: { status: 'CLOSED', closedById: req.user!.id, closedAt: new Date(), expectedCash: sum.expectedCash, countedCash: body.countedCash, difference: diff.toFixed(2), note: body.note },
    });
    await audit(tx, ctx(req), 'CASH_CLOSE', 'cash_session', id, { after: { expected: sum.expectedCash, counted: body.countedCash, difference: diff.toFixed(2) } });
    return { ...s, summary: sum };
  });
  res.json(result);
});

cashRouter.get('/sessions', requirePerm('cash.view_all', 'reports.finance'), async (req, res) => {
  const q = parse(paginationQuery, req.query);
  const [total, items] = await Promise.all([
    prisma.cashSession.count(),
    prisma.cashSession.findMany({ orderBy: { openedAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
  ]);
  const users = await prisma.user.findMany({ select: { id: true, fullName: true } });
  const name = (id: string | null) => users.find((u) => u.id === id)?.fullName ?? '';
  res.json({ total, items: items.map((s) => ({ ...s, openedByName: name(s.openedById), closedByName: name(s.closedById) })) });
});

cashRouter.get('/sessions/:id', requirePerm('cash.view_all', 'reports.finance', 'cash.operate'), async (req, res) => {
  const id = parse(uuid(), req.params.id);
  const s = await prisma.cashSession.findUnique({ where: { id }, include: { movements: { orderBy: { createdAt: 'asc' } } } });
  if (!s) throw notFound();
  const summary = await withTx((tx) => sessionSummary(tx, id));
  res.json({ ...s, summary });
});

// ═════════ Expenses ═════════
export const expensesRouter = Router();
expensesRouter.use(requireAuth);

expensesRouter.get('/categories', requirePerm('expenses.view', 'expenses.manage'), async (_req, res) => {
  res.json(await prisma.expenseCategory.findMany({ orderBy: { name: 'asc' } }));
});
expensesRouter.post('/categories', requirePerm('expenses.manage'), async (req, res) => {
  const data = parse(z.object({ name: z.string().trim().min(1).max(100), isActive: z.boolean().default(true) }), req.body);
  res.status(201).json(await prisma.expenseCategory.create({ data }));
});

expensesRouter.get('/', requirePerm('expenses.view'), async (req, res) => {
  const q = parse(paginationQuery.extend({ from: dateStr().optional(), to: dateStr().optional(), categoryId: uuid().optional(), includeVoided: z.enum(['true', 'false']).default('false') }), req.query);
  const where: Prisma.ExpenseWhereInput = {
    ...(q.includeVoided === 'false' ? { voidedAt: null } : {}),
    ...(q.categoryId ? { categoryId: q.categoryId } : {}),
    ...(q.from || q.to ? { paidDate: { gte: dateOnly(q.from ?? '2000-01-01'), lte: dateOnly(q.to ?? '2999-12-31') } } : {}),
    ...(q.q ? { description: { contains: q.q, mode: 'insensitive' } } : {}),
  };
  const [total, items, agg] = await Promise.all([
    prisma.expense.count({ where }),
    prisma.expense.findMany({ where, include: { category: true }, orderBy: [{ paidDate: 'desc' }, { createdAt: 'desc' }], skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    prisma.expense.aggregate({ where: { ...where, voidedAt: null }, _sum: { amount: true } }),
  ]);
  res.json({ total, items, totalAmount: money(dec(agg._sum.amount)).toFixed(2) });
});

const expenseSchema = z.object({
  categoryId: uuid(),
  description: z.string().trim().min(1, 'กรุณาระบุรายละเอียด').max(300),
  amount: moneyStr({ positive: true }),
  paidDate: dateStr(),
  method: z.enum(['CASH', 'TRANSFER', 'OTHER']),
  fromCashDrawer: z.boolean().default(false),
});

expensesRouter.post('/', requirePerm('expenses.manage'), attachmentUpload.single('attachment'), async (req, res) => {
  const raw = typeof req.body.data === 'string' ? JSON.parse(req.body.data) : req.body;
  const body = parse(expenseSchema, raw);
  let attachmentPath: string | null = null;
  if (req.file) {
    const ext = detectExt(req.file.buffer);
    if (!ext) throw badRequest('ไฟล์แนบไม่ถูกต้อง');
    const dir = path.join(config.uploadDir, 'expenses');
    await fs.mkdir(dir, { recursive: true });
    const name = `${crypto.randomUUID()}.${ext}`;
    await fs.writeFile(path.join(dir, name), req.file.buffer);
    attachmentPath = `expenses/${name}`;
  }
  const e = await withTx(async (tx) => {
    const fromDrawer = body.method === 'CASH' && body.fromCashDrawer;
    const session = fromDrawer ? await getOpenSessionLocked(tx, true) : null;
    const expenseNo = await nextDocNo(tx, 'EX');
    const created = await tx.expense.create({
      data: { expenseNo, categoryId: body.categoryId, description: body.description, amount: body.amount, paidDate: dateOnly(body.paidDate), method: body.method, fromCashDrawer: fromDrawer, cashSessionId: session?.id ?? null, attachmentPath, userId: req.user!.id },
    });
    if (session) await addCashMovement(tx, { sessionId: session.id, type: 'EXPENSE', amount: dec(body.amount).neg(), refType: 'EXPENSE', refId: created.id, note: body.description, userId: req.user!.id });
    await audit(tx, ctx(req), 'EXPENSE_CREATE', 'expense', created.id, { after: { ...body, expenseNo } });
    return created;
  });
  res.status(201).json(e);
});

expensesRouter.post('/:id/void', requirePerm('expenses.manage'), async (req, res) => {
  const id = parse(uuid(), req.params.id);
  const { reason } = parse(z.object({ reason: z.string().trim().min(1, 'กรุณาระบุเหตุผล').max(300) }), req.body);
  const e = await withTx(async (tx) => {
    const ex = await tx.expense.findUnique({ where: { id } });
    if (!ex) throw notFound();
    if (ex.voidedAt) throw conflict('รายการนี้ถูกยกเลิกแล้ว');
    if (ex.fromCashDrawer) {
      const s = await getOpenSessionLocked(tx, true);
      await addCashMovement(tx, { sessionId: s.id, type: 'EXPENSE', amount: dec(ex.amount), refType: 'EXPENSE', refId: ex.id, note: `ยกเลิกรายจ่าย ${ex.expenseNo}: ${reason}`, userId: req.user!.id });
    }
    const upd = await tx.expense.update({ where: { id }, data: { voidedAt: new Date(), voidedById: req.user!.id, voidReason: reason } });
    await audit(tx, ctx(req), 'EXPENSE_VOID', 'expense', id, { before: ex, after: { reason } });
    return upd;
  });
  res.json(e);
});

// ═════════ Promotions ═════════
export const promotionsRouter = Router();
promotionsRouter.use(requireAuth);

const promoSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    type: z.enum(['PERCENT_OFF', 'AMOUNT_OFF', 'FIXED_PRICE', 'BUY_X_GET_Y', 'QTY_DISCOUNT']),
    value: decimalStr({ min: 0, dp: 4 }).nullable().optional(),
    buyQty: decimalStr({ positive: true, dp: 4 }).nullable().optional(),
    getQty: decimalStr({ positive: true, dp: 4 }).nullable().optional(),
    minQty: decimalStr({ positive: true, dp: 4 }).nullable().optional(),
    priority: z.number().int().min(0).max(1000).default(0),
    tier: z.enum(['ALL', 'RETAIL', 'WHOLESALE']).default('ALL'),
    startAt: z.string().datetime({ offset: true }),
    endAt: z.string().datetime({ offset: true }).nullable().optional(),
    daysOfWeek: z.array(z.number().int().min(0).max(6)).default([]),
    startTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
    endTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
    isActive: z.boolean().default(true),
    productIds: z.array(uuid()).default([]),
    categoryIds: z.array(uuid()).default([]),
    confirmOverlap: z.boolean().default(false),
  })
  .superRefine((v, c) => {
    if (['PERCENT_OFF', 'QTY_DISCOUNT'].includes(v.type) && (!v.value || Number(v.value) <= 0 || Number(v.value) > 100)) c.addIssue({ code: 'custom', path: ['value'], message: 'เปอร์เซ็นต์ต้องอยู่ระหว่าง 0-100' });
    if (['AMOUNT_OFF', 'FIXED_PRICE'].includes(v.type) && (v.value === null || v.value === undefined)) c.addIssue({ code: 'custom', path: ['value'], message: 'กรุณาระบุจำนวนเงิน' });
    if (v.type === 'BUY_X_GET_Y' && (!v.buyQty || !v.getQty)) c.addIssue({ code: 'custom', path: ['buyQty'], message: 'กรุณาระบุจำนวนซื้อและจำนวนแถม' });
    if (v.type === 'QTY_DISCOUNT' && !v.minQty) c.addIssue({ code: 'custom', path: ['minQty'], message: 'กรุณาระบุจำนวนขั้นต่ำ' });
    if (!v.productIds.length && !v.categoryIds.length) c.addIssue({ code: 'custom', path: ['productIds'], message: 'เลือกสินค้าหรือหมวดหมู่อย่างน้อย 1 รายการ' });
    if (v.endAt && new Date(v.endAt) < new Date(v.startAt)) c.addIssue({ code: 'custom', path: ['endAt'], message: 'วันสิ้นสุดต้องหลังวันเริ่ม' });
  });

const promoInclude = { products: { include: { product: { select: { id: true, name: true, sku: true } } } }, categories: { include: { category: true } } };

promotionsRouter.get('/', requirePerm('promotions.manage', 'pos.sell'), async (_req, res) => {
  res.json(await prisma.promotion.findMany({ include: promoInclude, orderBy: [{ isActive: 'desc' }, { startAt: 'desc' }] }));
});

async function savePromotion(req: import('express').Request, id?: string) {
  const body = parse(promoSchema, req.body);
  // ตรวจโปรโมชั่นทับซ้อน — ต้องยืนยันก่อนบันทึก
  const others = (await prisma.promotion.findMany({ where: { isActive: true }, include: { products: true, categories: true } })).map(toPricingPromotion);
  const overlaps = findOverlappingPromotions(
    { id: id ?? 'new', startAt: body.startAt, endAt: body.endAt ?? null, productIds: body.productIds, categoryIds: body.categoryIds, tier: body.tier },
    others,
  );
  if (overlaps.length && body.isActive && !body.confirmOverlap) {
    throw conflict(`โปรโมชั่นนี้ทับซ้อนกับ: ${overlaps.map((o) => o.name).join(', ')} (ระบบจะใช้โปรที่ priority สูงกว่าเพียงโปรเดียวต่อรายการ) กรุณายืนยันหากตั้งใจ`, 'PROMOTION_OVERLAP', overlaps);
  }
  const data = {
    name: body.name, type: body.type, value: body.value ?? null, buyQty: body.buyQty ?? null, getQty: body.getQty ?? null, minQty: body.minQty ?? null,
    priority: body.priority, tier: body.tier, startAt: new Date(body.startAt), endAt: body.endAt ? new Date(body.endAt) : null,
    daysOfWeek: body.daysOfWeek, startTime: body.startTime ?? null, endTime: body.endTime ?? null, isActive: body.isActive,
  };
  return withTx(async (tx) => {
    let p;
    if (id) {
      await tx.promotionProduct.deleteMany({ where: { promotionId: id } });
      await tx.promotionCategory.deleteMany({ where: { promotionId: id } });
      p = await tx.promotion.update({ where: { id }, data });
    } else {
      p = await tx.promotion.create({ data: { ...data, createdById: req.user!.id } });
    }
    await tx.promotionProduct.createMany({ data: body.productIds.map((productId) => ({ promotionId: p.id, productId })) });
    await tx.promotionCategory.createMany({ data: body.categoryIds.map((categoryId) => ({ promotionId: p.id, categoryId })) });
    await audit(tx, ctx(req), id ? 'PROMOTION_UPDATE' : 'PROMOTION_CREATE', 'promotion', p.id, { after: body });
    return tx.promotion.findUnique({ where: { id: p.id }, include: promoInclude });
  });
}

promotionsRouter.post('/', requirePerm('promotions.manage'), async (req, res) => {
  res.status(201).json(await savePromotion(req));
});
promotionsRouter.put('/:id', requirePerm('promotions.manage'), async (req, res) => {
  res.json(await savePromotion(req, parse(uuid(), req.params.id)));
});
