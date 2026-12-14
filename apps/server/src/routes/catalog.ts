import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { dec } from '@grocery-pos/shared';
import { prisma } from '../db';
import { parse, paginationQuery, optionalText, uuid } from '../lib/validate';
import { badRequest, notFound } from '../lib/errors';
import { audit } from '../lib/audit';
import { ctx, hasPerm, requireAuth, requirePerm } from '../middleware/auth';
import { addBarcode, lookupCode, productInclude, productSchema, redactProductCost, saveProduct, saveProductImage } from '../services/products';
import { imageUpload, tableUpload } from '../lib/upload';
import { readTable, sendTable } from '../lib/export';
import { loadActivePromotions } from '../services/pricing';
import { withTx } from '../db';
import { StockLedger } from '../services/inventory';

export const catalogRouter = Router();
catalogRouter.use(requireAuth);

// ───────── Categories / Units / Brands ─────────
function simpleCrud(name: 'category' | 'unit' | 'brand', path: string, schema: z.ZodTypeAny) {
  const model = prisma[name] as unknown as {
    findMany: (a: unknown) => Promise<unknown[]>;
    create: (a: unknown) => Promise<{ id: string }>;
    update: (a: unknown) => Promise<{ id: string }>;
  };
  catalogRouter.get(`/${path}`, async (_req, res) => {
    res.json(await model.findMany({ orderBy: { name: 'asc' } }));
  });
  catalogRouter.post(`/${path}`, requirePerm('products.manage'), async (req, res) => {
    const data = parse(schema, req.body);
    const row = await model.create({ data });
    await audit(prisma, ctx(req), `${name.toUpperCase()}_CREATE`, name, row.id, { after: data });
    res.status(201).json(row);
  });
  catalogRouter.put(`/${path}/:id`, requirePerm('products.manage'), async (req, res) => {
    const data = parse(schema, req.body);
    const row = await model.update({ where: { id: parse(uuid(), req.params.id) }, data });
    await audit(prisma, ctx(req), `${name.toUpperCase()}_UPDATE`, name, row.id, { after: data });
    res.json(row);
  });
}
simpleCrud('category', 'categories', z.object({ name: z.string().trim().min(1).max(100), parentId: uuid().nullable().optional(), isActive: z.boolean().default(true) }));
simpleCrud('unit', 'units', z.object({ name: z.string().trim().min(1).max(50), allowDecimal: z.boolean().default(false) }));
simpleCrud('brand', 'brands', z.object({ name: z.string().trim().min(1).max(100) }));

// ───────── Products ─────────
catalogRouter.get('/products', requirePerm('products.view', 'pos.sell'), async (req, res) => {
  const q = parse(
    paginationQuery.extend({
      categoryId: uuid().optional(),
      status: z.enum(['active', 'inactive', 'all']).default('active'),
      stock: z.enum(['all', 'low', 'out']).default('all'),
    }),
    req.query,
  );
  const where: Prisma.ProductWhereInput = {
    deletedAt: null,
    ...(q.status === 'active' ? { isActive: true } : q.status === 'inactive' ? { isActive: false } : {}),
    ...(q.categoryId ? { categoryId: q.categoryId } : {}),
    ...(q.q
      ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { sku: { contains: q.q, mode: 'insensitive' } }, { barcodes: { some: { code: q.q } } }] }
      : {}),
  };
  let ids: string[] | null = null;
  if (q.stock !== 'all') {
    const rows = await prisma.$queryRaw<{ id: string }[]>`
      SELECT p.id FROM products p JOIN inventory_balances b ON b.product_id = p.id
      WHERE p.deleted_at IS NULL AND ${q.stock === 'out' ? Prisma.sql`b.qty_on_hand <= 0` : Prisma.sql`b.qty_on_hand > 0 AND b.qty_on_hand <= p.reorder_level`}`;
    ids = rows.map((r) => r.id);
    where.id = { in: ids };
  }
  const [total, items] = await Promise.all([
    prisma.product.count({ where }),
    prisma.product.findMany({ where, include: productInclude, orderBy: { name: 'asc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
  ]);
  const canCost = hasPerm(req, 'products.view_cost');
  res.json({ total, page: q.page, pageSize: q.pageSize, items: items.map((p) => redactProductCost(p, canCost)) });
});

catalogRouter.get('/products/lookup', requirePerm('products.view', 'pos.sell'), async (req, res) => {
  const { code } = parse(z.object({ code: z.string().trim().min(1).max(64) }), req.query);
  const found = await lookupCode(code);
  if (!found) throw notFound(`ไม่พบสินค้าที่มีรหัส ${code}`);
  res.json({ ...found, product: redactProductCost(found.product, hasPerm(req, 'products.view_cost')) });
});

catalogRouter.get('/products/export', requirePerm('products.view'), async (req, res) => {
  const format = String(req.query.format ?? 'csv');
  const canCost = hasPerm(req, 'products.view_cost');
  const products = await prisma.product.findMany({ where: { deletedAt: null }, include: productInclude, orderBy: { name: 'asc' } });
  const rows = products.map((p) => {
    const base = p.units.find((u) => u.isBase);
    const price = (tier: string) => base?.prices.find((x) => x.tier === tier && dec(x.minQty.toString()).eq(1))?.price.toString() ?? '';
    return {
      sku: p.sku, name: p.name, category: p.category?.name ?? '', brand: p.brand?.name ?? '', unit: p.baseUnit.name,
      barcode: base?.barcodes.map((b) => b.code).join('|') ?? '', retail_price: price('RETAIL'), wholesale_price: price('WHOLESALE'),
      cost: canCost ? p.balance?.averageCost.toString() ?? '0' : '', qty: p.balance?.qtyOnHand.toString() ?? '0',
      reorder_level: p.reorderLevel.toString(), track_expiry: p.trackExpiry ? 'Y' : 'N', status: p.isActive ? 'ACTIVE' : 'INACTIVE',
    };
  });
  const cols = ['sku', 'name', 'category', 'brand', 'unit', 'barcode', 'retail_price', 'wholesale_price', 'cost', 'qty', 'reorder_level', 'track_expiry', 'status'];
  await sendTable(res, format, 'products', rows, cols.map((c) => ({ key: c, header: c, numeric: ['retail_price', 'wholesale_price', 'cost'].includes(c) })));
});

/**
 * นำเข้าสินค้า CSV/XLSX — คอลัมน์: sku,name,category,brand,unit,barcode,retail_price,wholesale_price,reorder_level,track_expiry,opening_qty,cost,exp_date
 * sku มีอยู่แล้ว = อัปเดตชื่อ/หมวด/ราคา (ไม่แตะสต็อก) / sku ใหม่ = สร้างสินค้า (+ยอดยกมาถ้าระบุ)
 */
catalogRouter.post('/products/import', requirePerm('products.manage'), tableUpload.single('file'), async (req, res) => {
  if (!req.file) throw badRequest('กรุณาเลือกไฟล์');
  const rows = await readTable(req.file.buffer, req.file.originalname);
  if (rows.length > 5000) throw badRequest('นำเข้าได้ครั้งละไม่เกิน 5,000 แถว');
  const results: { row: number; sku: string; status: 'created' | 'updated' | 'error'; message?: string }[] = [];
  const findOrCreate = async (kind: 'category' | 'brand' | 'unit', name: string) => {
    if (!name) return null;
    const m = prisma[kind] as unknown as { findUnique: (a: unknown) => Promise<{ id: string } | null>; create: (a: unknown) => Promise<{ id: string }> };
    return (await m.findUnique({ where: { name } })) ?? (await m.create({ data: { name } }));
  };
  for (const [i, r] of rows.entries()) {
    const rowNo = i + 2;
    try {
      if (!r.name) throw new Error('ไม่มีชื่อสินค้า');
      const unit = await findOrCreate('unit', r.unit || 'ชิ้น');
      const category = await findOrCreate('category', r.category);
      const brand = await findOrCreate('brand', r.brand);
      const existing = r.sku ? await prisma.product.findUnique({ where: { sku: r.sku }, include: productInclude }) : null;
      const prices = [
        ...(r.retail_price ? [{ tier: 'RETAIL', minQty: '1', price: r.retail_price }] : []),
        ...(r.wholesale_price ? [{ tier: 'WHOLESALE', minQty: '1', price: r.wholesale_price }] : []),
      ];
      const barcodes = (r.barcode ?? '').split('|').map((s) => s.trim()).filter(Boolean);
      const input = parse(productSchema, {
        sku: r.sku || null,
        name: r.name,
        categoryId: category?.id ?? null,
        brandId: brand?.id ?? null,
        reorderLevel: r.reorder_level || '0',
        trackExpiry: /^(y|yes|true|1)$/i.test(r.track_expiry ?? ''),
        units: existing
          ? existing.units.filter((u) => u.isSaleEnabled || u.isBase).map((u) => ({
              unitId: u.unitId, factor: u.factor.toString(), isBase: u.isBase, isSaleEnabled: u.isSaleEnabled, isPurchaseDefault: u.isPurchaseDefault,
              barcodes: u.isBase ? [...new Set([...u.barcodes.map((b) => b.code), ...barcodes])] : u.barcodes.map((b) => b.code),
              prices: u.isBase && prices.length ? prices : u.prices.map((p) => ({ tier: p.tier, minQty: p.minQty.toString(), price: p.price.toString() })),
            }))
          : [{ unitId: unit!.id, factor: '1', isBase: true, barcodes, prices }],
        openingStock: !existing && r.opening_qty && Number(r.opening_qty) > 0 ? { qty: r.opening_qty, unitCost: r.cost || '0', expDate: r.exp_date || null } : null,
      });
      await saveProduct(input, req.user!, ctx(req), existing?.id);
      results.push({ row: rowNo, sku: r.sku ?? '', status: existing ? 'updated' : 'created' });
    } catch (e) {
      results.push({ row: rowNo, sku: r.sku ?? '', status: 'error', message: (e as Error).message });
    }
  }
  res.json({
    created: results.filter((r) => r.status === 'created').length,
    updated: results.filter((r) => r.status === 'updated').length,
    errors: results.filter((r) => r.status === 'error'),
  });
});

catalogRouter.get('/products/:id', requirePerm('products.view', 'pos.sell'), async (req, res) => {
  const p = await prisma.product.findUnique({ where: { id: parse(uuid(), req.params.id) }, include: productInclude });
  if (!p || p.deletedAt) throw notFound('ไม่พบสินค้า');
  const lots = await prisma.stockLot.findMany({ where: { productId: p.id, qtyRemaining: { gt: 0 } }, orderBy: [{ expDate: 'asc' }, { receivedAt: 'asc' }] });
  const canCost = hasPerm(req, 'products.view_cost');
  res.json({ ...redactProductCost(p, canCost), lots: lots.map((l) => (canCost ? l : { ...l, unitCost: undefined })) });
});

catalogRouter.get('/products/:id/price-history', requirePerm('products.view'), async (req, res) => {
  const id = parse(uuid(), req.params.id);
  res.json(
    await prisma.productPrice.findMany({ where: { productUnit: { productId: id } }, include: { productUnit: { include: { unit: true } } }, orderBy: { effectiveFrom: 'desc' } }),
  );
});

catalogRouter.post('/products', requirePerm('products.manage'), async (req, res) => {
  const body = parse(productSchema, req.body);
  if (body.openingStock && !hasPerm(req, 'inventory.adjust')) throw badRequest('ต้องมีสิทธิ์ปรับสต็อกเพื่อใส่ยอดยกมา');
  res.status(201).json(await saveProduct(body, req.user!, ctx(req)));
});

catalogRouter.put('/products/:id', requirePerm('products.manage'), async (req, res) => {
  const body = parse(productSchema.omit({ openingStock: true }), req.body);
  res.json(await saveProduct(body, req.user!, ctx(req), parse(uuid(), req.params.id)));
});

catalogRouter.post('/products/:id/status', requirePerm('products.manage'), async (req, res) => {
  const { isActive } = parse(z.object({ isActive: z.boolean() }), req.body);
  const id = parse(uuid(), req.params.id);
  const p = await prisma.product.update({ where: { id }, data: { isActive } });
  await audit(prisma, ctx(req), isActive ? 'PRODUCT_ENABLE' : 'PRODUCT_DISABLE', 'product', id);
  res.json(p);
});

catalogRouter.post('/products/:id/barcodes', requirePerm('products.manage'), async (req, res) => {
  const body = parse(z.object({ productUnitId: uuid(), code: optionalText(64) }), req.body);
  res.status(201).json(await addBarcode(parse(uuid(), req.params.id), body, ctx(req)));
});

catalogRouter.delete('/barcodes/:id', requirePerm('products.manage'), async (req, res) => {
  const id = parse(uuid(), req.params.id);
  const bc = await prisma.barcode.delete({ where: { id } });
  await audit(prisma, ctx(req), 'BARCODE_DELETE', 'barcode', id, { before: bc });
  res.json({ ok: true });
});

catalogRouter.post('/products/:id/image', requirePerm('products.manage'), imageUpload.single('image'), async (req, res) => {
  if (!req.file) throw badRequest('กรุณาเลือกรูปภาพ');
  res.json({ imagePath: await saveProductImage(parse(uuid(), req.params.id), req.file.buffer, ctx(req)) });
});

/** ข้อมูลสินค้าทั้งหมดสำหรับ POS (เก็บใน IndexedDB เพื่อค้นหาเร็วและใช้ตอน offline) — ไม่มีต้นทุน */
catalogRouter.get('/pos/catalog', requirePerm('pos.sell'), async (_req, res) => {
  const products = await prisma.product.findMany({
    where: { deletedAt: null, isActive: true },
    select: {
      id: true, sku: true, name: true, categoryId: true, imagePath: true, trackExpiry: true,
      balance: { select: { qtyOnHand: true } },
      units: {
        where: { isSaleEnabled: true },
        select: {
          id: true, factor: true, isBase: true, unit: { select: { name: true } }, barcodes: { select: { code: true } },
          prices: { where: { effectiveTo: null }, select: { tier: true, minQty: true, price: true } },
        },
      },
    },
    orderBy: { name: 'asc' },
  });
  res.json({ generatedAt: new Date().toISOString(), products, promotions: await loadActivePromotions(prisma) });
});

// เพิ่มยอดยกมาให้สินค้าที่มีอยู่ (ใช้ตอนเริ่มระบบ)
catalogRouter.post('/products/:id/opening-stock', requirePerm('inventory.adjust'), async (req, res) => {
  const id = parse(uuid(), req.params.id);
  const body = parse(productSchema.shape.openingStock.unwrap().unwrap(), req.body);
  await withTx(async (tx) => {
    const p = await tx.product.findUnique({ where: { id } });
    if (!p) throw notFound();
    if (p.trackExpiry && !body.expDate) throw badRequest('สินค้านี้ต้องระบุวันหมดอายุ');
    const ledger = await StockLedger.lock(tx, [id], req.user!.id);
    await ledger.receive(
      { productId: id, baseQty: dec(body.qty), unitCost: dec(body.unitCost), lotNo: body.lotNo || 'OPENING', expDate: body.expDate, sourceType: 'OPENING' },
      { type: 'OPENING', refType: 'PRODUCT', refId: id, reason: 'ยอดยกมา' },
    );
    await audit(tx, ctx(req), 'OPENING_STOCK', 'product', id, { after: body });
  });
  res.json({ ok: true });
});
