import { D, Dec, dec, money, qty as roundQty, sum, allocateProportionally } from './money';

/**
 * Pricing Engine — ฟังก์ชันบริสุทธิ์ (pure) ใช้ทั้งที่ server (แหล่งความจริง) และ frontend (แสดงผล/โหมด offline)
 * เพื่อให้ยอดที่หน้าจอแสดงตรงกับยอดที่ server บันทึกเสมอ
 *
 * กฎ:
 * 1. ราคาตั้งต้นเลือกจากระดับราคา (RETAIL/WHOLESALE) และขั้นจำนวน (minQty สูงสุดที่ <= จำนวนซื้อ)
 *    ถ้าไม่มีราคาส่งจะใช้ราคาปลีก
 * 2. โปรโมชั่นอัตโนมัติใช้ได้ "ไม่เกิน 1 รายการต่อบรรทัด" (ไม่ซ้อนกัน) เลือกตาม priority สูงสุด
 *    ถ้า priority เท่ากันเลือกอันที่ให้ส่วนลดมากที่สุด
 * 3. ถ้าบรรทัดมีการแก้ราคาเอง หรือให้ส่วนลดเอง จะไม่ใช้โปรโมชั่นอัตโนมัติในบรรทัดนั้น
 * 4. ส่วนลดท้ายบิลกระจายตามสัดส่วนยอดบรรทัด (เพื่อคำนวณกำไรรายสินค้า/คืนสินค้า)
 */

export type PriceTier = 'RETAIL' | 'WHOLESALE';
export type PromotionType = 'PERCENT_OFF' | 'AMOUNT_OFF' | 'FIXED_PRICE' | 'BUY_X_GET_Y' | 'QTY_DISCOUNT';

export interface PriceRow {
  tier: PriceTier;
  minQty: string;
  price: string;
}

export interface PricingUnit {
  productUnitId: string;
  productId: string;
  categoryId: string | null;
  factor: string;
  prices: PriceRow[];
}

export interface PricingPromotion {
  id: string;
  name: string;
  type: PromotionType;
  /** PERCENT_OFF/QTY_DISCOUNT: เปอร์เซ็นต์, AMOUNT_OFF: บาทต่อหน่วยฐาน, FIXED_PRICE: ราคาต่อหน่วยฐาน */
  value: string | null;
  buyQty: string | null;
  getQty: string | null;
  minQty: string | null;
  priority: number;
  tier: 'ALL' | PriceTier;
  productIds: string[];
  categoryIds: string[];
  startAt: string;
  endAt: string | null;
  daysOfWeek: number[] | null; // 0=อาทิตย์ ... 6=เสาร์ (เวลาไทย)
  startTime: string | null; // HH:mm เวลาไทย
  endTime: string | null;
  isActive: boolean;
}

export interface CartLineInput {
  productUnitId: string;
  qty: string;
  overrideUnitPrice?: string | null;
  manualDiscount?: string | null;
}

export interface QuoteInput {
  lines: CartLineInput[];
  tier: PriceTier;
  billDiscount?: string | null;
  now?: Date;
}

export interface QuotedLine {
  productUnitId: string;
  productId: string;
  qty: string;
  baseQty: string;
  factor: string;
  listPrice: string;
  unitPrice: string;
  priceOverridden: boolean;
  gross: string;
  promotionId: string | null;
  promotionName: string | null;
  promoDiscount: string;
  manualDiscount: string;
  lineDiscount: string;
  lineTotal: string;
  billDiscountShare: string;
  netAmount: string;
}

export interface Quote {
  lines: QuotedLine[];
  subtotal: string;
  lineDiscountTotal: string;
  billDiscount: string;
  total: string;
}

export class PricingError extends Error {
  constructor(
    message: string,
    public code: string,
  ) {
    super(message);
  }
}

export function resolveListPrice(unit: PricingUnit, tier: PriceTier, quantity: Dec): Dec | null {
  const pick = (t: PriceTier) => {
    const rows = unit.prices
      .filter((p) => p.tier === t && dec(p.minQty).lte(quantity))
      .sort((a, b) => dec(b.minQty).comparedTo(dec(a.minQty)));
    return rows.length ? dec(rows[0].price) : null;
  };
  if (tier === 'WHOLESALE') return pick('WHOLESALE') ?? pick('RETAIL');
  return pick('RETAIL');
}

/** แปลงเวลา UTC เป็นเวลาไทย (UTC+7 ไม่มี DST) */
export function bangkokParts(d: Date): { dow: number; hhmm: string; ymd: string } {
  const t = new Date(d.getTime() + 7 * 3600 * 1000);
  const hh = String(t.getUTCHours()).padStart(2, '0');
  const mm = String(t.getUTCMinutes()).padStart(2, '0');
  const ymd = `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
  return { dow: t.getUTCDay(), hhmm: `${hh}:${mm}`, ymd };
}

export function isPromotionActive(p: PricingPromotion, now: Date): boolean {
  if (!p.isActive) return false;
  if (new Date(p.startAt) > now) return false;
  if (p.endAt && new Date(p.endAt) < now) return false;
  const { dow, hhmm } = bangkokParts(now);
  if (p.daysOfWeek && p.daysOfWeek.length > 0 && !p.daysOfWeek.includes(dow)) return false;
  if (p.startTime && hhmm < p.startTime) return false;
  if (p.endTime && hhmm > p.endTime) return false;
  return true;
}

function promotionApplies(p: PricingPromotion, unit: PricingUnit, tier: PriceTier): boolean {
  if (p.tier !== 'ALL' && p.tier !== tier) return false;
  if (p.productIds.includes(unit.productId)) return true;
  if (unit.categoryId && p.categoryIds.includes(unit.categoryId)) return true;
  return false;
}

/** คำนวณส่วนลดจากโปรโมชั่น (ไม่เกินยอด gross) */
export function promotionDiscount(p: PricingPromotion, unitPrice: Dec, quantity: Dec, factor: Dec): Dec {
  const baseQty = quantity.times(factor);
  const gross = unitPrice.times(quantity);
  const pricePerBase = unitPrice.div(factor);
  const v = dec(p.value);
  let disc = new D(0);
  switch (p.type) {
    case 'PERCENT_OFF':
      disc = gross.times(v).div(100);
      break;
    case 'AMOUNT_OFF':
      disc = v.times(baseQty);
      break;
    case 'FIXED_PRICE':
      if (pricePerBase.gt(v)) disc = pricePerBase.minus(v).times(baseQty);
      break;
    case 'BUY_X_GET_Y': {
      const buy = dec(p.buyQty);
      const get = dec(p.getQty);
      if (buy.gt(0) && get.gt(0)) {
        const sets = baseQty.div(buy.plus(get)).floor();
        disc = sets.times(get).times(pricePerBase);
      }
      break;
    }
    case 'QTY_DISCOUNT':
      if (baseQty.gte(dec(p.minQty))) disc = gross.times(v).div(100);
      break;
  }
  disc = money(disc);
  if (disc.gt(gross)) disc = money(gross);
  if (disc.lt(0)) disc = new D(0);
  return disc;
}

export function quoteCart(
  input: QuoteInput,
  units: Map<string, PricingUnit>,
  promotions: PricingPromotion[],
): Quote {
  const now = input.now ?? new Date();
  const active = promotions.filter((p) => isPromotionActive(p, now));

  const lines: QuotedLine[] = input.lines.map((l) => {
    const unit = units.get(l.productUnitId);
    if (!unit) throw new PricingError('ไม่พบหน่วยขายของสินค้า', 'UNIT_NOT_FOUND');
    const q = roundQty(l.qty);
    if (q.lte(0)) throw new PricingError('จำนวนต้องมากกว่า 0', 'INVALID_QTY');
    const factor = dec(unit.factor);
    const list = resolveListPrice(unit, input.tier, q);
    if (list === null) throw new PricingError('สินค้านี้ยังไม่ได้ตั้งราคาขาย', 'NO_PRICE');

    const overridden = l.overrideUnitPrice !== undefined && l.overrideUnitPrice !== null && l.overrideUnitPrice !== '';
    const unitPrice = overridden ? money(l.overrideUnitPrice!) : money(list);
    if (unitPrice.lt(0)) throw new PricingError('ราคาต้องไม่ติดลบ', 'INVALID_PRICE');
    const gross = money(unitPrice.times(q));
    const manual = money(l.manualDiscount ?? 0);
    if (manual.lt(0)) throw new PricingError('ส่วนลดต้องไม่ติดลบ', 'INVALID_DISCOUNT');

    let promo: PricingPromotion | null = null;
    let promoDisc = new D(0);
    if (!overridden && manual.isZero()) {
      const candidates = active
        .filter((p) => promotionApplies(p, unit, input.tier))
        .map((p) => ({ p, d: promotionDiscount(p, unitPrice, q, factor) }))
        .filter((c) => c.d.gt(0))
        .sort((a, b) => b.p.priority - a.p.priority || b.d.comparedTo(a.d) || a.p.id.localeCompare(b.p.id));
      if (candidates.length) {
        promo = candidates[0].p;
        promoDisc = candidates[0].d;
      }
    }
    const lineDiscount = money(promoDisc.plus(manual));
    if (lineDiscount.gt(gross)) throw new PricingError('ส่วนลดเกินยอดสินค้า', 'DISCOUNT_EXCEEDS');
    const lineTotal = money(gross.minus(lineDiscount));
    return {
      productUnitId: unit.productUnitId,
      productId: unit.productId,
      qty: q.toString(),
      baseQty: roundQty(q.times(factor)).toString(),
      factor: factor.toString(),
      listPrice: money(list).toFixed(2),
      unitPrice: unitPrice.toFixed(2),
      priceOverridden: overridden,
      gross: gross.toFixed(2),
      promotionId: promo?.id ?? null,
      promotionName: promo?.name ?? null,
      promoDiscount: promoDisc.toFixed(2),
      manualDiscount: manual.toFixed(2),
      lineDiscount: lineDiscount.toFixed(2),
      lineTotal: lineTotal.toFixed(2),
      billDiscountShare: '0.00',
      netAmount: lineTotal.toFixed(2),
    };
  });

  const subtotal = sum(lines.map((l) => l.gross));
  const lineDiscountTotal = sum(lines.map((l) => l.lineDiscount));
  const afterLines = sum(lines.map((l) => l.lineTotal));
  const billDiscount = money(input.billDiscount ?? 0);
  if (billDiscount.lt(0)) throw new PricingError('ส่วนลดท้ายบิลต้องไม่ติดลบ', 'INVALID_DISCOUNT');
  if (billDiscount.gt(afterLines)) throw new PricingError('ส่วนลดท้ายบิลเกินยอดรวม', 'DISCOUNT_EXCEEDS');

  const shares = allocateProportionally(billDiscount, lines.map((l) => l.lineTotal));
  lines.forEach((l, i) => {
    l.billDiscountShare = money(shares[i]).toFixed(2);
    l.netAmount = money(dec(l.lineTotal).minus(shares[i])).toFixed(2);
  });

  return {
    lines,
    subtotal: money(subtotal).toFixed(2),
    lineDiscountTotal: money(lineDiscountTotal).toFixed(2),
    billDiscount: billDiscount.toFixed(2),
    total: money(afterLines.minus(billDiscount)).toFixed(2),
  };
}

/** หาโปรโมชั่นที่ช่วงเวลาและสินค้าทับซ้อนกัน เพื่อเตือนผู้ใช้ตอนสร้างโปรโมชั่น */
export function findOverlappingPromotions(
  target: Pick<PricingPromotion, 'id' | 'startAt' | 'endAt' | 'productIds' | 'categoryIds' | 'tier'>,
  others: Pick<PricingPromotion, 'id' | 'name' | 'startAt' | 'endAt' | 'productIds' | 'categoryIds' | 'tier' | 'isActive'>[],
): { id: string; name: string }[] {
  const tStart = new Date(target.startAt).getTime();
  const tEnd = target.endAt ? new Date(target.endAt).getTime() : Infinity;
  return others
    .filter((o) => o.id !== target.id && o.isActive)
    .filter((o) => {
      const oStart = new Date(o.startAt).getTime();
      const oEnd = o.endAt ? new Date(o.endAt).getTime() : Infinity;
      const timeOverlap = oStart <= tEnd && tStart <= oEnd;
      const tierOverlap = o.tier === 'ALL' || target.tier === 'ALL' || o.tier === target.tier;
      const scopeOverlap =
        o.productIds.some((p) => target.productIds.includes(p)) ||
        o.categoryIds.some((c) => target.categoryIds.includes(c));
      return timeOverlap && tierOverlap && scopeOverlap;
    })
    .map((o) => ({ id: o.id, name: o.name }));
}
