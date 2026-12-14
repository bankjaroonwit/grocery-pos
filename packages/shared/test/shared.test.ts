import { describe, it, expect } from 'vitest';
import {
  weightedAverageCost, allocateProportionally, quoteCart, PricingUnit, PricingPromotion,
  promptPayPayload, crc16ccitt, internalEan13, isValidEan13, findOverlappingPromotions,
} from '../src';

describe('weightedAverageCost', () => {
  it('ตัวอย่างในข้อกำหนด: 10@20 + 10@30 = 25', () => {
    expect(weightedAverageCost(10, 20, 10, 30).toNumber()).toBe(25);
  });
  it('สต็อกเป็นศูนย์ ใช้ต้นทุนใหม่', () => {
    expect(weightedAverageCost(0, 99, 5, 12.5).toNumber()).toBe(12.5);
  });
  it('รับเข้า 0 คงต้นทุนเดิม', () => {
    expect(weightedAverageCost(5, 10, 0, 50).toNumber()).toBe(10);
  });
  it('ทศนิยมละเอียด 6 ตำแหน่ง', () => {
    expect(weightedAverageCost(3, 10, 4, 11).toFixed(6)).toBe('10.571429');
  });
});

describe('allocateProportionally', () => {
  it('ผลรวมตรงพอดี', () => {
    const r = allocateProportionally('10.00', ['1', '1', '1']);
    expect(r.map((x) => x.toFixed(2))).toEqual(['3.33', '3.33', '3.34']);
  });
});

const unitA: PricingUnit = {
  productUnitId: 'u-a', productId: 'p-a', categoryId: 'c-1', factor: '1',
  prices: [
    { tier: 'RETAIL', minQty: '1', price: '10.00' },
    { tier: 'RETAIL', minQty: '10', price: '9.00' },
    { tier: 'WHOLESALE', minQty: '1', price: '8.50' },
  ],
};
const caseA: PricingUnit = {
  productUnitId: 'u-a-case', productId: 'p-a', categoryId: 'c-1', factor: '12',
  prices: [{ tier: 'RETAIL', minQty: '1', price: '110.00' }],
};
const units = new Map([[unitA.productUnitId, unitA], [caseA.productUnitId, caseA]]);
const basePromo: PricingPromotion = {
  id: 'pr1', name: 'ลด 10%', type: 'PERCENT_OFF', value: '10', buyQty: null, getQty: null, minQty: null,
  priority: 0, tier: 'ALL', productIds: ['p-a'], categoryIds: [], startAt: '2020-01-01T00:00:00Z',
  endAt: null, daysOfWeek: null, startTime: null, endTime: null, isActive: true,
};

describe('quoteCart', () => {
  it('ราคาปลีก/ขั้นจำนวน/ราคาส่ง', () => {
    expect(quoteCart({ tier: 'RETAIL', lines: [{ productUnitId: 'u-a', qty: '2' }] }, units, []).total).toBe('20.00');
    expect(quoteCart({ tier: 'RETAIL', lines: [{ productUnitId: 'u-a', qty: '10' }] }, units, []).total).toBe('90.00');
    expect(quoteCart({ tier: 'WHOLESALE', lines: [{ productUnitId: 'u-a', qty: '2' }] }, units, []).total).toBe('17.00');
    // ไม่มีราคาส่งสำหรับลัง → ใช้ราคาปลีก
    expect(quoteCart({ tier: 'WHOLESALE', lines: [{ productUnitId: 'u-a-case', qty: '1' }] }, units, []).total).toBe('110.00');
  });
  it('baseQty ตาม conversion factor', () => {
    const q = quoteCart({ tier: 'RETAIL', lines: [{ productUnitId: 'u-a-case', qty: '2' }] }, units, []);
    expect(q.lines[0].baseQty).toBe('24');
  });
  it('โปรโมชั่นไม่ซ้อน เลือก priority สูงสุด', () => {
    const p2: PricingPromotion = { ...basePromo, id: 'pr2', name: 'ลด 1 บาท', type: 'AMOUNT_OFF', value: '1', priority: 5 };
    const q = quoteCart({ tier: 'RETAIL', lines: [{ productUnitId: 'u-a', qty: '3' }] }, units, [basePromo, p2]);
    expect(q.lines[0].promotionId).toBe('pr2');
    expect(q.total).toBe('27.00');
  });
  it('ซื้อ 2 แถม 1', () => {
    const p: PricingPromotion = { ...basePromo, type: 'BUY_X_GET_Y', value: null, buyQty: '2', getQty: '1' };
    const q = quoteCart({ tier: 'RETAIL', lines: [{ productUnitId: 'u-a', qty: '7' }] }, units, [p]);
    expect(q.lines[0].promoDiscount).toBe('20.00');
    expect(q.total).toBe('50.00');
  });
  it('ส่วนลดเองยกเลิกโปรโมชั่นอัตโนมัติ', () => {
    const q = quoteCart({ tier: 'RETAIL', lines: [{ productUnitId: 'u-a', qty: '1', manualDiscount: '2' }] }, units, [basePromo]);
    expect(q.lines[0].promotionId).toBeNull();
    expect(q.total).toBe('8.00');
  });
  it('โปรโมชั่นหมดอายุไม่ถูกใช้', () => {
    const p = { ...basePromo, endAt: '2021-01-01T00:00:00Z' };
    expect(quoteCart({ tier: 'RETAIL', lines: [{ productUnitId: 'u-a', qty: '1' }] }, units, [p]).total).toBe('10.00');
  });
  it('ส่วนลดท้ายบิลกระจายครบ', () => {
    const q = quoteCart({ tier: 'RETAIL', billDiscount: '1.00', lines: [
      { productUnitId: 'u-a', qty: '1' }, { productUnitId: 'u-a', qty: '2' } ] }, units, []);
    expect(q.total).toBe('29.00');
    expect(q.lines.map((l) => l.billDiscountShare)).toEqual(['0.33', '0.67']);
  });
  it('ส่วนลดเกินยอดต้องผิดพลาด', () => {
    expect(() => quoteCart({ tier: 'RETAIL', billDiscount: '100', lines: [{ productUnitId: 'u-a', qty: '1' }] }, units, [])).toThrow();
  });
});

describe('promptpay & barcode', () => {
  it('CRC16 ตามมาตรฐาน', () => {
    expect(crc16ccitt('123456789')).toBe('29B1');
  });
  it('payload เบอร์โทร', () => {
    const p = promptPayPayload('0812345678', 100);
    expect(p).toContain('0066812345678');
    expect(p).toContain('5406100.00');
    expect(p.slice(-8, -4)).toBe('6304');
  });
  it('EAN-13 ภายในร้าน', () => {
    const c = internalEan13(1);
    expect(c).toHaveLength(13);
    expect(isValidEan13(c)).toBe(true);
    expect(isValidEan13('8850999320014')).toBe(isValidEan13('8850999320014'));
  });
  it('ตรวจโปรโมชั่นทับซ้อน', () => {
    const r = findOverlappingPromotions(basePromo, [{ ...basePromo, id: 'x', name: 'อื่น' }]);
    expect(r).toHaveLength(1);
  });
});
