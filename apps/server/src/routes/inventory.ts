import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { dateStr, optionalText, parse, paginationQuery, uuid } from '../lib/validate';
import { notFound } from '../lib/errors';
import { audit } from '../lib/audit';
import { bangkokRange } from '../lib/dates';
import { ctx, hasPerm, requireAuth, requirePerm } from '../middleware/auth';
import { adjustmentSchema, createAdjustment, createCountSchema, createStockCount, inventoryIntegrityCheck, postStockCount, updateCountSchema, updateStockCount } from '../services/stock';
import { grSchema, paySupplier, poSchema, postGoodsReceipt, saveGoodsReceipt, savePurchaseOrder, setPurchaseOrderStatus, supplierBalance, supplierPaymentSchema } from '../services/purchasing';
import { expiryReport } from '../services/reports';

export const inventoryRouter = Router();
inventoryRouter.use(requireAuth);

inventoryRouter.get('/movements', requirePerm('inventory.view'), async (req, res) => {
  const q = parse(paginationQuery.extend({ productId: uuid().optional(), type: z.string().optional(), from: dateStr().optional(), to: dateStr().optional() }), req.query);
  const where: Prisma.StockMovementWhereInput = {
    ...(q.productId ? { productId: q.productId } : {}),
    ...(q.type ? { type: q.type as Prisma.EnumMovementTypeFilter['equals'] } : {}),
  };
  if (q.from || q.to) {
    const { start, end } = bangkokRange(q.from ?? '2000-01-01', q.to ?? '2999-12-31');
    where.createdAt = { gte: start, lt: end };
  }
  const [total, items] = await Promise.all([
    prisma.stockMovement.count({ where }),
    prisma.stockMovement.findMany({
      where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize,
      include: { product: { select: { name: true, sku: true, baseUnit: { select: { name: true } } } }, lot: { select: { lotNo: true, expDate: true } } },
    }),
  ]);
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(items.map((i) => i.userId).filter(Boolean) as string[])] } }, select: { id: true, fullName: true } });
  const canCost = hasPerm(req, 'products.view_cost');
  res.json({
    total,
    items: items.map((m) => ({ ...m, unitCost: canCost ? m.unitCost : undefined, avgCostAfter: canCost ? m.avgCostAfter : undefined, userName: users.find((u) => u.id === m.userId)?.fullName ?? '' })),
  });
});

inventoryRouter.get('/lots', requirePerm('inventory.view'), async (req, res) => {
  const q = parse(z.object({ mode: z.enum(['near', 'expired', 'all']).default('near'), days: z.coerce.number().int().min(1).max(3650).optional() }), req.query);
  res.json(await expiryReport(q.mode, q.days));
});

inventoryRouter.post('/lots/:id/status', requirePerm('inventory.adjust'), async (req, res) => {
  const id = parse(uuid(), req.params.id);
  const { status } = parse(z.object({ status: z.enum(['ACTIVE', 'QUARANTINED']) }), req.body);
  const lot = await prisma.stockLot.update({ where: { id }, data: { status } });
  await audit(prisma, ctx(req), 'LOT_STATUS', 'stock_lot', id, { after: { status } });
  res.json(lot);
});

inventoryRouter.post('/adjustments', requirePerm('inventory.adjust'), async (req, res) => {
  res.status(201).json(await createAdjustment(parse(adjustmentSchema, req.body), req.user!, ctx(req)));
});

inventoryRouter.get('/adjustments', requirePerm('inventory.view'), async (req, res) => {
  const q = parse(paginationQuery, req.query);
  const [total, items] = await Promise.all([
    prisma.stockAdjustment.count(),
    prisma.stockAdjustment.findMany({ orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { items: true } }),
  ]);
  res.json({ total, items });
});

inventoryRouter.get('/counts', requirePerm('inventory.view', 'inventory.count'), async (_req, res) => {
  res.json(await prisma.stockCount.findMany({ orderBy: { createdAt: 'desc' }, take: 100, include: { _count: { select: { items: true } } } }));
});
inventoryRouter.post('/counts', requirePerm('inventory.count'), async (req, res) => {
  res.status(201).json(await createStockCount(parse(createCountSchema, req.body), req.user!, ctx(req)));
});
inventoryRouter.get('/counts/:id', requirePerm('inventory.view', 'inventory.count'), async (req, res) => {
  const sc = await prisma.stockCount.findUnique({ where: { id: parse(uuid(), req.params.id) }, include: { items: true } });
  if (!sc) throw notFound();
  const products = await prisma.product.findMany({ where: { id: { in: sc.items.map((i) => i.productId) } }, select: { id: true, name: true, sku: true, baseUnit: { select: { name: true } }, barcodes: { select: { code: true } } } });
  res.json({ ...sc, items: sc.items.map((i) => ({ ...i, product: products.find((p) => p.id === i.productId) })) });
});
inventoryRouter.put('/counts/:id', requirePerm('inventory.count'), async (req, res) => {
  res.json(await updateStockCount(parse(uuid(), req.params.id), parse(updateCountSchema, req.body)));
});
inventoryRouter.post('/counts/:id/post', requirePerm('inventory.adjust'), async (req, res) => {
  res.json(await postStockCount(parse(uuid(), req.params.id), req.user!, ctx(req)));
});
inventoryRouter.post('/counts/:id/cancel', requirePerm('inventory.count'), async (req, res) => {
  const id = parse(uuid(), req.params.id);
  const r = await prisma.stockCount.updateMany({ where: { id, status: 'DRAFT' }, data: { status: 'CANCELLED' } });
  if (!r.count) throw notFound('ไม่พบใบตรวจนับสถานะร่าง');
  await audit(prisma, ctx(req), 'COUNT_CANCEL', 'stock_count', id);
  res.json({ ok: true });
});

inventoryRouter.get('/integrity', requirePerm('inventory.adjust'), async (_req, res) => {
  const issues = await inventoryIntegrityCheck();
  res.json({ ok: issues.length === 0, issues });
});

// ═════════ Purchasing ═════════
export const purchasingRouter = Router();
purchasingRouter.use(requireAuth);

const supplierSchema = z.object({
  code: optionalText(30),
  name: z.string().trim().min(1, 'กรุณาระบุชื่อผู้จำหน่าย').max(200),
  contactName: optionalText(100),
  phone: optionalText(50),
  address: optionalText(500),
  taxId: optionalText(20),
  note: optionalText(500),
  isActive: z.boolean().default(true),
});

purchasingRouter.get('/suppliers', requirePerm('purchasing.view', 'suppliers.manage'), async (req, res) => {
  const q = parse(paginationQuery, req.query);
  const items = await prisma.supplier.findMany({
    where: { deletedAt: null, ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { phone: { contains: q.q } }] } : {}) },
    orderBy: { name: 'asc' },
  });
  const payables = await prisma.supplierInvoice.groupBy({ by: ['supplierId'], where: { status: { in: ['OPEN', 'PARTIAL'] } }, _sum: { totalAmount: true, paidAmount: true } });
  res.json(items.map((s) => {
    const p = payables.find((x) => x.supplierId === s.id);
    return { ...s, payable: p ? (Number(p._sum.totalAmount) - Number(p._sum.paidAmount)).toFixed(2) : '0.00' };
  }));
});
purchasingRouter.get('/suppliers/:id', requirePerm('purchasing.view'), async (req, res) => {
  const id = parse(uuid(), req.params.id);
  const s = await prisma.supplier.findUnique({
    where: { id },
    include: {
      purchaseOrders: { orderBy: { orderDate: 'desc' }, take: 50 },
      receipts: { orderBy: { receivedDate: 'desc' }, take: 50 },
      invoices: { orderBy: { invoiceDate: 'desc' }, take: 100 },
      payments: { orderBy: { paidAt: 'desc' }, take: 100 },
    },
  });
  if (!s) throw notFound();
  res.json({ ...s, payable: await supplierBalance(id) });
});
purchasingRouter.post('/suppliers', requirePerm('suppliers.manage'), async (req, res) => {
  const data = parse(supplierSchema, req.body);
  const s = await prisma.supplier.create({ data });
  await audit(prisma, ctx(req), 'SUPPLIER_CREATE', 'supplier', s.id, { after: data });
  res.status(201).json(s);
});
purchasingRouter.put('/suppliers/:id', requirePerm('suppliers.manage'), async (req, res) => {
  const id = parse(uuid(), req.params.id);
  const data = parse(supplierSchema, req.body);
  const s = await prisma.supplier.update({ where: { id }, data });
  await audit(prisma, ctx(req), 'SUPPLIER_UPDATE', 'supplier', id, { after: data });
  res.json(s);
});

const poInclude = { supplier: true, items: { include: { productUnit: { include: { unit: true, product: { select: { id: true, name: true, sku: true } } } } } } } satisfies Prisma.PurchaseOrderInclude;
purchasingRouter.get('/orders', requirePerm('purchasing.view'), async (req, res) => {
  const q = parse(paginationQuery.extend({ status: z.string().optional() }), req.query);
  const where: Prisma.PurchaseOrderWhereInput = { ...(q.status ? { status: q.status as never } : {}), ...(q.q ? { poNo: { contains: q.q } } : {}) };
  const [total, items] = await Promise.all([
    prisma.purchaseOrder.count({ where }),
    prisma.purchaseOrder.findMany({ where, include: { supplier: { select: { name: true } } }, orderBy: { orderDate: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
  ]);
  res.json({ total, items });
});
purchasingRouter.get('/orders/:id', requirePerm('purchasing.view'), async (req, res) => {
  const po = await prisma.purchaseOrder.findUnique({ where: { id: parse(uuid(), req.params.id) }, include: { ...poInclude, receipts: true } });
  if (!po) throw notFound();
  res.json(po);
});
purchasingRouter.post('/orders', requirePerm('purchasing.manage'), async (req, res) => {
  res.status(201).json(await savePurchaseOrder(parse(poSchema, req.body), req.user!, ctx(req)));
});
purchasingRouter.put('/orders/:id', requirePerm('purchasing.manage'), async (req, res) => {
  res.json(await savePurchaseOrder(parse(poSchema, req.body), req.user!, ctx(req), parse(uuid(), req.params.id)));
});
purchasingRouter.post('/orders/:id/status', requirePerm('purchasing.manage'), async (req, res) => {
  const { status } = parse(z.object({ status: z.enum(['ORDERED', 'CANCELLED', 'CLOSED']) }), req.body);
  res.json(await setPurchaseOrderStatus(parse(uuid(), req.params.id), status, ctx(req)));
});

const grInclude = {
  supplier: true, purchaseOrder: { select: { poNo: true } }, invoice: true,
  items: { include: { productUnit: { include: { unit: true, product: { select: { id: true, name: true, sku: true, trackExpiry: true } } } } } },
} satisfies Prisma.GoodsReceiptInclude;
purchasingRouter.get('/receipts', requirePerm('purchasing.view'), async (req, res) => {
  const q = parse(paginationQuery.extend({ status: z.string().optional() }), req.query);
  const where: Prisma.GoodsReceiptWhereInput = { ...(q.status ? { status: q.status as never } : {}), ...(q.q ? { OR: [{ grNo: { contains: q.q } }, { invoiceNo: { contains: q.q } }] } : {}) };
  const [total, items] = await Promise.all([
    prisma.goodsReceipt.count({ where }),
    prisma.goodsReceipt.findMany({ where, include: { supplier: { select: { name: true } }, purchaseOrder: { select: { poNo: true } } }, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
  ]);
  res.json({ total, items });
});
purchasingRouter.get('/receipts/:id', requirePerm('purchasing.view'), async (req, res) => {
  const gr = await prisma.goodsReceipt.findUnique({ where: { id: parse(uuid(), req.params.id) }, include: grInclude });
  if (!gr) throw notFound();
  res.json(gr);
});
purchasingRouter.post('/receipts', requirePerm('purchasing.receive'), async (req, res) => {
  res.status(201).json(await saveGoodsReceipt(parse(grSchema, req.body), req.user!, ctx(req)));
});
purchasingRouter.put('/receipts/:id', requirePerm('purchasing.receive'), async (req, res) => {
  res.json(await saveGoodsReceipt(parse(grSchema, req.body), req.user!, ctx(req), parse(uuid(), req.params.id)));
});
purchasingRouter.post('/receipts/:id/post', requirePerm('purchasing.receive'), async (req, res) => {
  res.json(await postGoodsReceipt(parse(uuid(), req.params.id), req.user!, ctx(req)));
});
purchasingRouter.post('/receipts/:id/cancel', requirePerm('purchasing.receive'), async (req, res) => {
  const id = parse(uuid(), req.params.id);
  const r = await prisma.goodsReceipt.updateMany({ where: { id, status: 'DRAFT' }, data: { status: 'CANCELLED' } });
  if (!r.count) throw notFound('ยกเลิกได้เฉพาะใบรับสินค้าสถานะร่าง');
  await audit(prisma, ctx(req), 'GR_CANCEL', 'goods_receipt', id);
  res.json({ ok: true });
});

purchasingRouter.get('/invoices', requirePerm('purchasing.view', 'suppliers.pay'), async (req, res) => {
  const q = parse(z.object({ status: z.enum(['OPEN', 'PAID', 'ALL']).default('OPEN'), supplierId: uuid().optional() }), req.query);
  res.json(
    await prisma.supplierInvoice.findMany({
      where: { ...(q.status === 'OPEN' ? { status: { in: ['OPEN', 'PARTIAL'] } } : q.status === 'PAID' ? { status: 'PAID' } : {}), ...(q.supplierId ? { supplierId: q.supplierId } : {}) },
      include: { supplier: { select: { name: true } }, goodsReceipt: { select: { grNo: true } }, payments: true },
      orderBy: { invoiceDate: 'desc' },
    }),
  );
});
purchasingRouter.post('/payments', requirePerm('suppliers.pay'), async (req, res) => {
  res.status(201).json(await paySupplier(parse(supplierPaymentSchema, req.body), req.user!, ctx(req)));
});
