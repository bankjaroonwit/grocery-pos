import fs from 'node:fs/promises';
import path from 'node:path';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { dec, internalEan13, normalizeBarcode } from '@grocery-pos/shared';
import { prisma, Tx, withTx } from '../db';
import { AuthUser } from '../middleware/auth';
import { badRequest, conflict, notFound } from '../lib/errors';
import { dateStr, decimalStr, moneyStr, optionalText, qtyStr, uuid } from '../lib/validate';
import { nextCounter } from '../lib/sequence';
import { audit, AuditCtx } from '../lib/audit';
import { config } from '../config';
import { detectExt } from '../lib/upload';
import { StockLedger } from './inventory';

const priceRow = z.object({ tier: z.enum(['RETAIL', 'WHOLESALE']), minQty: qtyStr().default('1'), price: moneyStr() });

export const productUnitSchema = z.object({
  id: uuid().optional(),
  unitId: uuid(),
  factor: decimalStr({ positive: true, dp: 4 }),
  isBase: z.boolean().default(false),
  isSaleEnabled: z.boolean().default(true),
  isPurchaseDefault: z.boolean().default(false),
  barcodes: z.array(z.string().trim().min(1).max(64)).default([]),
  generateBarcode: z.boolean().default(false),
  prices: z.array(priceRow).default([]),
});

export const productSchema = z.object({
  sku: z.string().trim().max(50).optional().nullable(),
  name: z.string().trim().min(1, 'กรุณาระบุชื่อสินค้า').max(200),
  description: optionalText(1000),
  categoryId: uuid().optional().nullable(),
  brandId: uuid().optional().nullable(),
  reorderLevel: decimalStr({ min: 0, dp: 4 }).default('0'),
  trackExpiry: z.boolean().default(false),
  isActive: z.boolean().default(true),
  units: z.array(productUnitSchema).min(1, 'ต้องมีหน่วยนับอย่างน้อย 1 หน่วย'),
  openingStock: z
    .object({ qty: qtyStr(), unitCost: decimalStr({ min: 0, dp: 6 }), lotNo: optionalText(100), expDate: dateStr().optional().nullable() })
    .optional()
    .nullable(),
});
export type ProductInput = z.infer<typeof productSchema>;

export const productInclude = {
  category: true,
  brand: true,
  baseUnit: true,
  balance: true,
  units: { include: { unit: true, barcodes: true, prices: { where: { effectiveTo: null }, orderBy: [{ tier: 'asc' }, { minQty: 'asc' }] } }, orderBy: { factor: 'asc' } },
} satisfies Prisma.ProductInclude;

function validateUnits(units: ProductInput['units']) {
  const bases = units.filter((u) => u.isBase);
  if (bases.length !== 1) throw badRequest('ต้องมีหน่วยฐาน (หน่วยเล็กที่สุด) 1 หน่วยเท่านั้น');
  if (!dec(bases[0].factor).eq(1)) throw badRequest('หน่วยฐานต้องมีอัตราแปลง (factor) = 1');
  if (new Set(units.map((u) => u.unitId)).size !== units.length) throw badRequest('หน่วยนับซ้ำกัน');
  const codes = units.flatMap((u) => u.barcodes.map(normalizeBarcode));
  if (new Set(codes).size !== codes.length) throw badRequest('บาร์โค้ดในสินค้านี้ซ้ำกัน');
}

async function assertBarcodesFree(tx: Tx, codes: string[], productId?: string) {
  if (!codes.length) return;
  const found = await tx.barcode.findMany({ where: { code: { in: codes } }, include: { product: { select: { name: true } } } });
  const clash = found.filter((b) => b.productId !== productId);
  if (clash.length) {
    throw conflict(`บาร์โค้ด ${clash.map((c) => `${c.code} (ใช้กับ "${c.product.name}")`).join(', ')} ถูกใช้แล้ว`, 'DUPLICATE_BARCODE');
  }
}

export async function generateBarcode(tx: Tx): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const code = internalEan13(await nextCounter(tx, 'BARCODE'));
    if (!(await tx.barcode.findUnique({ where: { code } }))) return code;
  }
  throw conflict('สร้างบาร์โค้ดไม่สำเร็จ', 'BARCODE_GEN');
}

async function generateSku(tx: Tx): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const sku = `P${String(await nextCounter(tx, 'SKU')).padStart(6, '0')}`;
    if (!(await tx.product.findUnique({ where: { sku } }))) return sku;
  }
  throw conflict('สร้างรหัสสินค้าไม่สำเร็จ', 'SKU_GEN');
}

/** บันทึกราคาแบบเก็บประวัติ: ราคาไหนเปลี่ยน → ปิดแถวเดิม (effective_to) แล้วเพิ่มแถวใหม่ */
async function syncPrices(tx: Tx, productUnitId: string, rows: z.infer<typeof priceRow>[], userId: string) {
  const now = new Date();
  const current = await tx.productPrice.findMany({ where: { productUnitId, effectiveTo: null } });
  const key = (t: string, m: unknown) => `${t}|${dec(m as string).toString()}`;
  const wanted = new Map(rows.map((r) => [key(r.tier, r.minQty), r]));
  if (wanted.size !== rows.length) throw badRequest('ราคาซ้ำ (ระดับราคาและจำนวนขั้นต่ำเดียวกัน)');
  for (const c of current) {
    const w = wanted.get(key(c.tier, c.minQty.toString()));
    if (!w || !dec(w.price).eq(dec(c.price.toString()))) {
      await tx.productPrice.update({ where: { id: c.id }, data: { effectiveTo: now } });
    } else wanted.delete(key(c.tier, c.minQty.toString()));
  }
  for (const w of wanted.values()) {
    await tx.productPrice.create({ data: { productUnitId, tier: w.tier, minQty: w.minQty, price: w.price, effectiveFrom: now, createdById: userId } });
  }
}

export async function saveProduct(input: ProductInput, user: AuthUser, actx: AuditCtx, id?: string) {
  validateUnits(input.units);
  const productId = await withTx(async (tx) => {
    const allCodes = input.units.flatMap((u) => u.barcodes.map(normalizeBarcode));
    await assertBarcodesFree(tx, allCodes, id);
    const base = input.units.find((u) => u.isBase)!;
    const data = {
      name: input.name,
      description: input.description,
      categoryId: input.categoryId ?? null,
      brandId: input.brandId ?? null,
      reorderLevel: input.reorderLevel,
      trackExpiry: input.trackExpiry,
      isActive: input.isActive,
    };
    let product;
    let before: unknown = null;
    if (id) {
      const existing = await tx.product.findUnique({ where: { id }, include: productInclude });
      if (!existing || existing.deletedAt) throw notFound('ไม่พบสินค้า');
      before = existing;
      if (existing.baseUnitId !== base.unitId) {
        const moved = await tx.stockMovement.count({ where: { productId: id } });
        if (moved > 0) throw conflict('เปลี่ยนหน่วยฐานไม่ได้ เพราะสินค้ามีประวัติสต็อกแล้ว', 'BASE_UNIT_LOCKED');
      }
      product = await tx.product.update({ where: { id }, data: { ...data, sku: input.sku || existing.sku, baseUnitId: base.unitId } });
    } else {
      product = await tx.product.create({ data: { ...data, sku: input.sku || (await generateSku(tx)), baseUnitId: base.unitId } });
      await tx.inventoryBalance.create({ data: { productId: product.id } });
    }

    const existingUnits = await tx.productUnit.findMany({ where: { productId: product.id } });
    await tx.productUnit.updateMany({ where: { productId: product.id }, data: { isBase: false } });
    for (const u of input.units) {
      let pu = existingUnits.find((e) => e.unitId === u.unitId);
      const unitData = { factor: u.factor, isBase: u.isBase, isSaleEnabled: u.isSaleEnabled, isPurchaseDefault: u.isPurchaseDefault };
      if (pu) {
        if (!dec(pu.factor.toString()).eq(dec(u.factor))) {
          const used = await tx.saleItem.count({ where: { productUnitId: pu.id } });
          if (used > 0) throw conflict('เปลี่ยนอัตราแปลงหน่วยที่เคยขายแล้วไม่ได้ ให้สร้างหน่วยใหม่แทน', 'FACTOR_LOCKED');
        }
        pu = await tx.productUnit.update({ where: { id: pu.id }, data: unitData });
      } else {
        pu = await tx.productUnit.create({ data: { productId: product.id, unitId: u.unitId, ...unitData } });
      }
      const codes = u.barcodes.map(normalizeBarcode);
      const currentCodes = await tx.barcode.findMany({ where: { productUnitId: pu.id } });
      for (const c of currentCodes) if (!codes.includes(c.code)) await tx.barcode.delete({ where: { id: c.id } });
      for (const [i, code] of codes.entries()) {
        if (!currentCodes.find((c) => c.code === code)) {
          await tx.barcode.create({ data: { code, productId: product.id, productUnitId: pu.id, isPrimary: i === 0 } });
        }
      }
      if (u.generateBarcode) {
        await tx.barcode.create({ data: { code: await generateBarcode(tx), productId: product.id, productUnitId: pu.id, isGenerated: true, isPrimary: codes.length === 0 } });
      }
      await syncPrices(tx, pu.id, u.prices, user.id);
    }
    // หน่วยที่ไม่ได้ส่งมา: ปิดการขาย (ไม่ลบ เพราะอาจถูกอ้างอิงในบิลเก่า)
    for (const e of existingUnits) {
      if (!input.units.find((u) => u.unitId === e.unitId)) {
        await tx.productUnit.update({ where: { id: e.id }, data: { isSaleEnabled: false, isBase: false } });
      }
    }

    if (!id && input.openingStock && dec(input.openingStock.qty).gt(0)) {
      const ledger = await StockLedger.lock(tx, [product.id], user.id);
      await ledger.receive(
        { productId: product.id, baseQty: dec(input.openingStock.qty), unitCost: dec(input.openingStock.unitCost), lotNo: input.openingStock.lotNo || 'OPENING', expDate: input.openingStock.expDate, sourceType: 'OPENING' },
        { type: 'OPENING', refType: 'PRODUCT', refId: product.id, reason: 'ยอดยกมาตอนสร้างสินค้า' },
      );
    }
    await audit(tx, actx, id ? 'PRODUCT_UPDATE' : 'PRODUCT_CREATE', 'product', product.id, { before, after: input });
    return product.id;
  });
  return prisma.product.findUniqueOrThrow({ where: { id: productId }, include: productInclude });
}

export async function addBarcode(productId: string, body: { productUnitId: string; code?: string | null }, actx: AuditCtx) {
  return withTx(async (tx) => {
    const pu = await tx.productUnit.findUnique({ where: { id: body.productUnitId } });
    if (!pu || pu.productId !== productId) throw notFound('ไม่พบหน่วยสินค้า');
    const code = body.code ? normalizeBarcode(body.code) : await generateBarcode(tx);
    await assertBarcodesFree(tx, [code]);
    const bc = await tx.barcode.create({ data: { code, productId, productUnitId: pu.id, isGenerated: !body.code } });
    await audit(tx, actx, 'BARCODE_ADD', 'barcode', bc.id, { after: { code, productId } });
    return bc;
  });
}

export async function saveProductImage(productId: string, buf: Buffer, actx: AuditCtx) {
  const ext = detectExt(buf);
  if (!ext || ext === 'pdf') throw badRequest('ไฟล์รูปภาพไม่ถูกต้อง');
  const p = await prisma.product.findUnique({ where: { id: productId } });
  if (!p) throw notFound();
  const dir = path.join(config.uploadDir, 'products');
  await fs.mkdir(dir, { recursive: true });
  const name = `${productId}-${Date.now()}.${ext}`;
  await fs.writeFile(path.join(dir, name), buf);
  const rel = `products/${name}`;
  await prisma.product.update({ where: { id: productId }, data: { imagePath: rel } });
  await audit(prisma, actx, 'PRODUCT_IMAGE', 'product', productId, { after: { imagePath: rel } });
  return rel;
}

/** ค้นหาสินค้าจากบาร์โค้ด (ตรงตัว) หรือ SKU */
export async function lookupCode(code: string) {
  const c = normalizeBarcode(code);
  const bc = await prisma.barcode.findUnique({ where: { code: c } });
  if (bc) {
    const product = await prisma.product.findUnique({ where: { id: bc.productId }, include: productInclude });
    if (product && !product.deletedAt) return { product, productUnitId: bc.productUnitId, matchedBy: 'BARCODE' as const };
  }
  const bySku = await prisma.product.findFirst({ where: { sku: c, deletedAt: null }, include: productInclude });
  if (bySku) return { product: bySku, productUnitId: bySku.units.find((u) => u.isBase)?.id ?? bySku.units[0]?.id, matchedBy: 'SKU' as const };
  return null;
}

/** ลบข้อมูลต้นทุนออกเมื่อผู้ใช้ไม่มีสิทธิ์ products.view_cost */
export function redactProductCost<T extends { balance?: { averageCost?: unknown } | null }>(p: T, canSee: boolean): T {
  if (canSee || !p.balance) return p;
  const { averageCost: _ac, ...rest } = p.balance as Record<string, unknown>;
  return { ...p, balance: rest } as T;
}
