import Decimal from 'decimal.js';

/**
 * ทุกการคำนวณเงิน/จำนวนต้องผ่าน Decimal เท่านั้น ห้ามใช้ number (floating point)
 * ค่าที่ส่งข้าม API ใช้ string เช่น "12.50"
 */
export const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
export type Dec = InstanceType<typeof D>;
export type DecInput = string | number | Dec | { toString(): string };

export function dec(v: DecInput | null | undefined): Dec {
  if (v === null || v === undefined || v === '') return new D(0);
  return new D(typeof v === 'object' ? v.toString() : v);
}

/** ปัดเป็นสตางค์ (2 ตำแหน่ง) แบบ ROUND_HALF_UP */
export function money(v: DecInput): Dec {
  return dec(v).toDecimalPlaces(2, D.ROUND_HALF_UP);
}

/** ปัดจำนวนสินค้า (4 ตำแหน่ง) */
export function qty(v: DecInput): Dec {
  return dec(v).toDecimalPlaces(4, D.ROUND_HALF_UP);
}

/** ปัดต้นทุนต่อหน่วย (6 ตำแหน่ง) */
export function unitCost(v: DecInput): Dec {
  return dec(v).toDecimalPlaces(6, D.ROUND_HALF_UP);
}

export function moneyStr(v: DecInput): string {
  return money(v).toFixed(2);
}

export function sum(values: DecInput[]): Dec {
  return values.reduce<Dec>((acc, v) => acc.plus(dec(v)), new D(0));
}

const thbFormatter = new Intl.NumberFormat('th-TH', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** แสดงผลเงินบาท เช่น 1,234.50 */
export function formatBaht(v: DecInput | null | undefined): string {
  return thbFormatter.format(Number(money(dec(v)).toFixed(2)));
}

export function formatQty(v: DecInput | null | undefined): string {
  const d = dec(v);
  return d.isInteger() ? d.toFixed(0) : d.toDecimalPlaces(4).toString();
}

/**
 * Moving Weighted Average
 * ต้นทุนเฉลี่ยใหม่ = (มูลค่าสต็อกเดิม + มูลค่ารับเข้า) / (จำนวนเดิม + จำนวนรับเข้า)
 * - ถ้าสต็อกเดิม <= 0 ใช้ต้นทุนของสินค้าที่รับเข้าเป็นต้นทุนใหม่
 */
export function weightedAverageCost(
  oldQty: DecInput,
  oldAvgCost: DecInput,
  inQty: DecInput,
  inUnitCost: DecInput,
): Dec {
  const oq = dec(oldQty);
  const iq = dec(inQty);
  if (iq.lte(0)) return unitCost(oldAvgCost);
  if (oq.lte(0)) return unitCost(inUnitCost);
  const totalValue = oq.times(dec(oldAvgCost)).plus(iq.times(dec(inUnitCost)));
  return unitCost(totalValue.div(oq.plus(iq)));
}

/** แบ่งยอดเงินตามสัดส่วน โดยรายการสุดท้ายรับเศษ เพื่อให้ผลรวมตรงพอดี */
export function allocateProportionally(total: DecInput, weights: DecInput[], dp = 2): Dec[] {
  const t = dec(total);
  const ws = weights.map(dec);
  const wsum = sum(ws);
  if (ws.length === 0) return [];
  if (wsum.isZero()) {
    const res = ws.map(() => new D(0));
    res[res.length - 1] = t;
    return res;
  }
  let allocated = new D(0);
  return ws.map((w, i) => {
    if (i === ws.length - 1) return t.minus(allocated);
    const share = t.times(w).div(wsum).toDecimalPlaces(dp, D.ROUND_HALF_UP);
    allocated = allocated.plus(share);
    return share;
  });
}
