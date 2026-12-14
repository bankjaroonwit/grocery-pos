import { PricingPromotion, PricingUnit } from '@grocery-pos/shared';
import { prisma, Tx } from '../db';

type Db = Tx | typeof prisma;

/** โหลดราคาปัจจุบันของหน่วยขายที่ระบุ ในรูปแบบที่ pricing engine ใช้ */
export async function loadPricingUnits(db: Db, productUnitIds: string[]): Promise<Map<string, PricingUnit & { productName: string; unitName: string; isActive: boolean; trackExpiry: boolean }>> {
  const units = await db.productUnit.findMany({
    where: { id: { in: [...new Set(productUnitIds)] } },
    include: {
      unit: true,
      product: true,
      prices: { where: { effectiveTo: null } },
    },
  });
  return new Map(
    units.map((u) => [
      u.id,
      {
        productUnitId: u.id,
        productId: u.productId,
        categoryId: u.product.categoryId,
        factor: u.factor.toString(),
        prices: u.prices.map((p) => ({ tier: p.tier, minQty: p.minQty.toString(), price: p.price.toString() })),
        productName: u.product.name,
        unitName: u.unit.name,
        isActive: u.product.isActive && !u.product.deletedAt && u.isSaleEnabled,
        trackExpiry: u.product.trackExpiry,
      },
    ]),
  );
}

export async function loadActivePromotions(db: Db, now = new Date()): Promise<PricingPromotion[]> {
  const rows = await db.promotion.findMany({
    where: { isActive: true, startAt: { lte: now }, OR: [{ endAt: null }, { endAt: { gte: now } }] },
    include: { products: true, categories: true },
  });
  return rows.map(toPricingPromotion);
}

export function toPricingPromotion(p: {
  id: string; name: string; type: PricingPromotion['type']; value: { toString(): string } | null;
  buyQty: { toString(): string } | null; getQty: { toString(): string } | null; minQty: { toString(): string } | null;
  priority: number; tier: PricingPromotion['tier']; startAt: Date; endAt: Date | null; daysOfWeek: number[];
  startTime: string | null; endTime: string | null; isActive: boolean;
  products: { productId: string }[]; categories: { categoryId: string }[];
}): PricingPromotion {
  return {
    id: p.id,
    name: p.name,
    type: p.type,
    value: p.value?.toString() ?? null,
    buyQty: p.buyQty?.toString() ?? null,
    getQty: p.getQty?.toString() ?? null,
    minQty: p.minQty?.toString() ?? null,
    priority: p.priority,
    tier: p.tier,
    productIds: p.products.map((x) => x.productId),
    categoryIds: p.categories.map((x) => x.categoryId),
    startAt: p.startAt.toISOString(),
    endAt: p.endAt?.toISOString() ?? null,
    daysOfWeek: p.daysOfWeek.length ? p.daysOfWeek : null,
    startTime: p.startTime,
    endTime: p.endTime,
    isActive: p.isActive,
  };
}
