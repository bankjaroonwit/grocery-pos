import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { quoteCart } from '@grocery-pos/shared';
import { prisma } from '../db';
import { dateStr, parse, paginationQuery, uuid } from '../lib/validate';
import { audit } from '../lib/audit';
import { bangkokRange } from '../lib/dates';
import { notFound } from '../lib/errors';
import { ctx, hasPerm, requireAuth, requirePerm } from '../middleware/auth';
import { createSale, createSaleSchema, getSale, redactCost, saleLineSchema, voidSale } from '../services/sales';
import { createReturn, createReturnSchema } from '../services/returns';
import { loadActivePromotions, loadPricingUnits } from '../services/pricing';

export const salesRouter = Router();
salesRouter.use(requireAuth);

/** คำนวณราคาจาก server (แหล่งความจริง) ก่อนกดชำระเงิน */
salesRouter.post('/quote', requirePerm('pos.sell'), async (req, res) => {
  const body = parse(
    z.object({ lines: z.array(saleLineSchema).min(1), priceTier: z.enum(['RETAIL', 'WHOLESALE']).default('RETAIL'), billDiscount: z.string().optional() }),
    req.body,
  );
  const units = await loadPricingUnits(prisma, body.lines.map((l) => l.productUnitId));
  const promos = await loadActivePromotions(prisma);
  res.json(quoteCart({ lines: body.lines, tier: body.priceTier, billDiscount: body.billDiscount }, units, promos));
});

salesRouter.post('/', requirePerm('pos.sell'), async (req, res) => {
  const body = parse(createSaleSchema, req.body);
  const result = await createSale(body, req.user!, ctx(req));
  res.status(result.duplicate ? 200 : 201).json({ ...result, sale: redactCost(result.sale, hasPerm(req, 'products.view_cost')) });
});

salesRouter.get('/', requirePerm('sales.view'), async (req, res) => {
  const q = parse(
    paginationQuery.extend({
      from: dateStr().optional(),
      to: dateStr().optional(),
      status: z.enum(['COMPLETED', 'VOIDED']).optional(),
      customerId: uuid().optional(),
      cashierId: uuid().optional(),
      credit: z.enum(['true', 'false']).optional(),
    }),
    req.query,
  );
  const where: Prisma.SaleWhereInput = {
    ...(q.status ? { status: q.status } : {}),
    ...(q.customerId ? { customerId: q.customerId } : {}),
    ...(q.cashierId ? { cashierId: q.cashierId } : {}),
    ...(q.credit === 'true' ? { creditAmount: { gt: 0 } } : {}),
    ...(q.q ? { OR: [{ saleNo: { contains: q.q, mode: 'insensitive' } }, { customer: { name: { contains: q.q, mode: 'insensitive' } } }] } : {}),
  };
  if (q.from || q.to) {
    const { start, end } = bangkokRange(q.from ?? '2000-01-01', q.to ?? '2999-12-31');
    where.soldAt = { gte: start, lt: end };
  }
  // พนักงานที่ไม่มีสิทธิ์ดูรายงานการเงิน เห็นเฉพาะบิลของตัวเอง
  if (!hasPerm(req, 'reports.sales')) where.cashierId = req.user!.id;
  const [total, items] = await Promise.all([
    prisma.sale.count({ where }),
    prisma.sale.findMany({
      where,
      orderBy: { soldAt: 'desc' },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      select: {
        id: true, saleNo: true, status: true, soldAt: true, total: true, paidAmount: true, creditAmount: true, source: true,
        customer: { select: { id: true, name: true } }, cashierId: true, _count: { select: { items: true, returns: true } },
      },
    }),
  ]);
  res.json({ total, page: q.page, pageSize: q.pageSize, items });
});

salesRouter.get('/:id', requirePerm('sales.view'), async (req, res) => {
  const sale = await getSale(parse(uuid(), req.params.id));
  if (!hasPerm(req, 'reports.sales') && sale.cashierId !== req.user!.id) throw notFound('ไม่พบบิลขาย');
  res.json(redactCost(sale, hasPerm(req, 'products.view_cost')));
});

salesRouter.post('/:id/reprint', requirePerm('sales.reprint'), async (req, res) => {
  const id = parse(uuid(), req.params.id);
  await prisma.sale.update({ where: { id }, data: { printCount: { increment: 1 } } });
  await audit(prisma, ctx(req), 'SALE_REPRINT', 'sale', id);
  res.json(redactCost(await getSale(id), hasPerm(req, 'products.view_cost')));
});

salesRouter.post('/:id/printed', requirePerm('pos.sell'), async (req, res) => {
  await prisma.sale.update({ where: { id: parse(uuid(), req.params.id) }, data: { printCount: { increment: 1 } } });
  res.json({ ok: true });
});

salesRouter.post('/:id/void', requirePerm('sales.void'), async (req, res) => {
  const { reason } = parse(z.object({ reason: z.string().trim().min(1, 'กรุณาระบุเหตุผล').max(300) }), req.body);
  res.json(redactCost(await voidSale(parse(uuid(), req.params.id), reason, req.user!, ctx(req)), hasPerm(req, 'products.view_cost')));
});

// ───────── Returns ─────────
export const returnsRouter = Router();
returnsRouter.use(requireAuth);

returnsRouter.post('/', requirePerm('sales.return'), async (req, res) => {
  const body = parse(createReturnSchema, req.body);
  const r = await createReturn(body, req.user!, ctx(req));
  res.status(r.duplicate ? 200 : 201).json(r);
});

returnsRouter.get('/', requirePerm('sales.view'), async (req, res) => {
  const q = parse(paginationQuery.extend({ from: dateStr().optional(), to: dateStr().optional() }), req.query);
  const where: Prisma.SaleReturnWhereInput = {};
  if (q.from || q.to) {
    const { start, end } = bangkokRange(q.from ?? '2000-01-01', q.to ?? '2999-12-31');
    where.createdAt = { gte: start, lt: end };
  }
  if (q.q) where.OR = [{ returnNo: { contains: q.q } }, { sale: { saleNo: { contains: q.q } } }];
  const [total, items] = await Promise.all([
    prisma.saleReturn.count({ where }),
    prisma.saleReturn.findMany({
      where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize,
      include: { sale: { select: { saleNo: true } }, items: { include: { saleItem: { select: { productName: true, unitName: true } } } }, refunds: true },
    }),
  ]);
  res.json({ total, items });
});
