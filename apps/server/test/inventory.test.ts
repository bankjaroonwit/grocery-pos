import { beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { prisma } from '../src/db';
import { balance, Client, createProduct, key, openSession, resetDb, sell, setupAdmin } from './helpers';
import { bangkokToday, addDays } from '../src/lib/dates';

let admin: Client;
beforeEach(async () => {
  await resetDb();
  admin = await setupAdmin();
});

async function supplier() {
  return (await admin.post('/api/purchasing/suppliers', { name: 'บริษัทค้าส่ง จำกัด', phone: '021234567' })).body.id as string;
}

async function receive(body: Record<string, unknown>) {
  const gr = await admin.post('/api/purchasing/receipts', body);
  if (gr.status !== 201) throw new Error(JSON.stringify(gr.body));
  const posted = await admin.post(`/api/purchasing/receipts/${gr.body.id}/post`);
  if (posted.status !== 200) throw new Error(JSON.stringify(posted.body));
  return posted.body;
}

describe('รับสินค้าเข้าและต้นทุนถัวเฉลี่ย', () => {
  it('ตัวอย่างในข้อกำหนด: 10@20 + 10@30 = 25', async () => {
    const p = await createProduct(admin, { opening: { qty: '10', unitCost: '20' } });
    const s = await supplier();
    await receive({ supplierId: s, items: [{ productUnitId: p.unitId, qty: '10', unitCost: '30' }] });
    expect(await balance(p.id)).toEqual({ qty: '20', avg: '25' });
  });

  it('รับเป็นลัง (conversion factor) + กระจายค่าขนส่ง/ส่วนลดเข้าต้นทุน', async () => {
    const a = await createProduct(admin, { caseFactor: '12' });
    const b = await createProduct(admin);
    const s = await supplier();
    // A: 2 ลัง x 120 = 240, B: 10 ชิ้น x 16 = 160, ค่าส่ง 50, ส่วนลดท้ายบิล 10 → extra 40 กระจาย 240:160 = 24:16
    const gr = await receive({
      supplierId: s, freightAmount: '50', discountAmount: '10',
      items: [{ productUnitId: a.caseUnitId, qty: '2', unitCost: '120' }, { productUnitId: b.unitId, qty: '10', unitCost: '16' }],
    });
    expect(gr.totalAmount).toBe('440');
    expect(await balance(a.id)).toEqual({ qty: '24', avg: '11' }); // (240+24)/24
    expect(await balance(b.id)).toEqual({ qty: '10', avg: '17.6' }); // (160+16)/10
    expect(gr.invoice.totalAmount).toBe('440');
  });

  it('ต้นทุนไม่เปลี่ยนจนกว่าจะยืนยันใบรับ (DRAFT)', async () => {
    const p = await createProduct(admin, { opening: { qty: '10', unitCost: '20' } });
    const s = await supplier();
    const gr = await admin.post('/api/purchasing/receipts', { supplierId: s, items: [{ productUnitId: p.unitId, qty: '10', unitCost: '30' }] });
    expect(gr.body.status).toBe('DRAFT');
    expect(await balance(p.id)).toEqual({ qty: '10', avg: '20' });
    const again = await admin.post(`/api/purchasing/receipts/${gr.body.id}/post`);
    expect(again.status).toBe(200);
    const twice = await admin.post(`/api/purchasing/receipts/${gr.body.id}/post`);
    expect(twice.status).toBe(409);
    expect((await balance(p.id)).qty).toBe('20');
  });

  it('ต้นทุนของบิลขายเก่าไม่เปลี่ยนเมื่อรับสินค้าราคาใหม่', async () => {
    const p = await createProduct(admin, { retail: '50', opening: { qty: '10', unitCost: '20' } });
    await openSession(admin);
    const sale = await sell(admin, [{ productUnitId: p.unitId, qty: '5' }]);
    const s = await supplier();
    await receive({ supplierId: s, items: [{ productUnitId: p.unitId, qty: '5', unitCost: '40' }] });
    expect((await balance(p.id)).avg).toBe('30'); // (5*20 + 5*40)/10
    const after = await prisma.saleItem.findFirstOrThrow({ where: { saleId: sale.body.sale.id } });
    expect(after.unitCostSnapshot.toString()).toBe('20');
  });

  it('ใบสั่งซื้อ → รับไม่ครบ (PARTIAL) → รับครบ (RECEIVED) และห้ามรับเกิน', async () => {
    const p = await createProduct(admin, { caseFactor: '12' });
    const s = await supplier();
    const po = await admin.post('/api/purchasing/orders', { supplierId: s, items: [{ productUnitId: p.caseUnitId, qty: '5', unitCost: '100' }] });
    expect(po.status).toBe(201);
    await admin.post(`/api/purchasing/orders/${po.body.id}/status`, { status: 'ORDERED' });
    const detail = await admin.get(`/api/purchasing/orders/${po.body.id}`);
    const poItemId = detail.body.items[0].id;
    await receive({ supplierId: s, purchaseOrderId: po.body.id, items: [{ purchaseOrderItemId: poItemId, productUnitId: p.caseUnitId, qty: '2', unitCost: '100' }] });
    expect((await admin.get(`/api/purchasing/orders/${po.body.id}`)).body.status).toBe('PARTIAL');
    await expect(receive({ supplierId: s, purchaseOrderId: po.body.id, items: [{ purchaseOrderItemId: poItemId, productUnitId: p.caseUnitId, qty: '4', unitCost: '100' }] })).rejects.toThrow(/OVER_RECEIPT/);
    // รายการเดียวกันรับเป็นหลายล็อต
    await receive({
      supplierId: s, purchaseOrderId: po.body.id,
      items: [
        { purchaseOrderItemId: poItemId, productUnitId: p.caseUnitId, qty: '1', unitCost: '100', lotNo: 'L-A', expDate: '2030-01-01' },
        { purchaseOrderItemId: poItemId, productUnitId: p.caseUnitId, qty: '2', unitCost: '100', lotNo: 'L-B', expDate: '2030-06-01' },
      ],
    });
    expect((await admin.get(`/api/purchasing/orders/${po.body.id}`)).body.status).toBe('RECEIVED');
    expect((await balance(p.id)).qty).toBe('60');
    expect(await prisma.stockLot.count({ where: { productId: p.id } })).toBe(3);
  });

  it('จ่ายเงินผู้จำหน่ายบางส่วน → ยอดค้างลดลง', async () => {
    const p = await createProduct(admin);
    const s = await supplier();
    const gr = await receive({ supplierId: s, items: [{ productUnitId: p.unitId, qty: '10', unitCost: '50' }] });
    const pay = await admin.post('/api/purchasing/payments', { supplierInvoiceId: gr.invoice.id, amount: '200', method: 'TRANSFER' });
    expect(pay.status).toBe(201);
    const sup = await admin.get(`/api/purchasing/suppliers/${s}`);
    expect(sup.body.payable).toBe('300.00');
    const over = await admin.post('/api/purchasing/payments', { supplierInvoiceId: gr.invoice.id, amount: '301', method: 'TRANSFER' });
    expect(over.status).toBe(400);
  });
});

describe('ล็อต วันหมดอายุ และ FEFO', () => {
  it('ตัดล็อตที่หมดอายุก่อน (FEFO) และบันทึก allocation ต่อบิล', async () => {
    const p = await createProduct(admin, { trackExpiry: true });
    const s = await supplier();
    const today = bangkokToday();
    await receive({
      supplierId: s,
      items: [
        { productUnitId: p.unitId, qty: '5', unitCost: '10', lotNo: 'LATE', expDate: addDays(today, 60) },
        { productUnitId: p.unitId, qty: '5', unitCost: '10', lotNo: 'EARLY', expDate: addDays(today, 10) },
      ],
    });
    await openSession(admin);
    const sale = await sell(admin, [{ productUnitId: p.unitId, qty: '7' }]);
    expect(sale.status).toBe(201);
    const allocs = sale.body.sale.items[0].allocations.map((a: { lot: { lotNo: string }; baseQty: string }) => [a.lot.lotNo, a.baseQty]);
    expect(allocs).toEqual([['EARLY', '5'], ['LATE', '2']]);
  });

  it('สินค้าที่ต้องมีวันหมดอายุ ต้องระบุตอนรับเข้า', async () => {
    const p = await createProduct(admin, { trackExpiry: true });
    const s = await supplier();
    const r = await admin.post('/api/purchasing/receipts', { supplierId: s, items: [{ productUnitId: p.unitId, qty: '5', unitCost: '10' }] });
    expect(r.status).toBe(400);
  });

  it('ห้ามขายสินค้าหมดอายุ (นโยบาย BLOCK) แต่ตัดทิ้งได้', async () => {
    const p = await createProduct(admin, { opening: { qty: '5', unitCost: '10', expDate: addDays(bangkokToday(), -1), lotNo: 'OLD' } });
    await openSession(admin);
    const r = await sell(admin, [{ productUnitId: p.unitId, qty: '1' }]);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('EXPIRED_STOCK');
    const exp = await admin.get('/api/reports/expiry?mode=expired');
    expect(exp.body).toHaveLength(1);
    const w = await admin.post('/api/inventory/adjustments', { type: 'EXPIRED_WRITE_OFF', reason: 'หมดอายุ', items: [{ productId: p.id, qty: '5' }] });
    expect(w.status).toBe(201);
    expect((await balance(p.id)).qty).toBe('0');
  });

  it('นโยบาย WARN: ขายได้แต่มีคำเตือน', async () => {
    await admin.put('/api/settings/inventory', { expiredSalePolicy: 'WARN', nearExpiryDays: 30, defaultCreditDays: 30 });
    const p = await createProduct(admin, { opening: { qty: '5', unitCost: '10', expDate: addDays(bangkokToday(), -1) } });
    await openSession(admin);
    const r = await sell(admin, [{ productUnitId: p.unitId, qty: '1' }]);
    expect(r.status).toBe(201);
    expect(r.body.warnings[0]).toMatch(/หมดอายุ/);
  });

  it('รายงานสินค้าใกล้หมดอายุ / ใกล้หมด / หมดสต็อก', async () => {
    await createProduct(admin, { opening: { qty: '5', unitCost: '10', expDate: addDays(bangkokToday(), 5) }, reorderLevel: '10' });
    await createProduct(admin, { reorderLevel: '1' });
    expect((await admin.get('/api/reports/expiry?mode=near')).body).toHaveLength(1);
    const low = await admin.get('/api/reports/low-stock');
    expect(low.body.map((r: { status: string }) => r.status).sort()).toEqual(['LOW', 'OUT']);
  });
});

describe('ปรับสต็อกและตรวจนับ', () => {
  it('ปรับสต็อกต้องมีเหตุผล และสร้าง movement', async () => {
    const p = await createProduct(admin, { opening: { qty: '10', unitCost: '8' } });
    const noReason = await admin.post('/api/inventory/adjustments', { type: 'LOSS', reason: '', items: [{ productId: p.id, qty: '1' }] });
    expect(noReason.status).toBe(400);
    const r = await admin.post('/api/inventory/adjustments', { type: 'DAMAGE', reason: 'ขวดแตก', items: [{ productId: p.id, qty: '2' }] });
    expect(r.status).toBe(201);
    const up = await admin.post('/api/inventory/adjustments', { type: 'ADJUSTMENT_IN', reason: 'พบของเพิ่ม', items: [{ productId: p.id, qty: '2', unitCost: '11' }] });
    expect(up.status).toBe(201);
    expect(await balance(p.id)).toEqual({ qty: '10', avg: '8.6' }); // (8*8 + 2*11)/10
    const mv = await admin.get(`/api/inventory/movements?productId=${p.id}`);
    expect(mv.body.items.map((m: { type: string }) => m.type).sort()).toEqual(['ADJUSTMENT_IN', 'DAMAGE', 'OPENING']);
    const out = await admin.post('/api/inventory/adjustments', { type: 'LOSS', reason: 'หาย', items: [{ productId: p.id, qty: '99' }] });
    expect(out.status).toBe(409);
  });

  it('ตรวจนับ → ยืนยัน → ปรับตามส่วนต่าง', async () => {
    const a = await createProduct(admin, { opening: { qty: '10', unitCost: '5' } });
    const b = await createProduct(admin, { opening: { qty: '10', unitCost: '5' } });
    const sc = await admin.post('/api/inventory/counts', { productIds: [a.id, b.id] });
    expect(sc.status).toBe(201);
    await admin.put(`/api/inventory/counts/${sc.body.id}`, { items: [{ productId: a.id, countedQty: '8' }, { productId: b.id, countedQty: '12' }] });
    const post = await admin.post(`/api/inventory/counts/${sc.body.id}/post`);
    expect(post.body).toEqual({ gainValue: '10.00', lossValue: '10.00' });
    expect((await balance(a.id)).qty).toBe('8');
    expect((await balance(b.id)).qty).toBe('12');
    expect((await admin.get('/api/inventory/integrity')).body.ok).toBe(true);
  });
});

describe('คืนสินค้าและคืนเงิน', () => {
  it('คืนบางรายการ/บางจำนวน อ้างอิงต้นทุนเดิม คืนเข้าสต็อก และคืนเงินสด', async () => {
    const p = await createProduct(admin, { retail: '30', opening: { qty: '10', unitCost: '20' } });
    const q = await createProduct(admin, { retail: '10', opening: { qty: '10', unitCost: '5' } });
    await openSession(admin, '0');
    const sale = await sell(admin, [{ productUnitId: p.unitId, qty: '4' }, { productUnitId: q.unitId, qty: '2' }], { cashTendered: '140' });
    // ต้นทุนปัจจุบันเปลี่ยนหลังขาย
    const sup = (await admin.post('/api/purchasing/suppliers', { name: 'S' })).body.id;
    const gr = await admin.post('/api/purchasing/receipts', { supplierId: sup, items: [{ productUnitId: p.unitId, qty: '6', unitCost: '40' }] });
    await admin.post(`/api/purchasing/receipts/${gr.body.id}/post`);
    const itemP = sale.body.sale.items.find((i: { productId: string }) => i.productId === p.id);
    const r = await admin.post('/api/returns', { idempotencyKey: key(), saleId: sale.body.sale.id, reason: 'ลูกค้าเปลี่ยนใจ', refundMethod: 'CASH', items: [{ saleItemId: itemP.id, qty: '1', disposition: 'RESTOCK' }] });
    expect(r.status).toBe(201);
    expect(r.body.saleReturn.amount).toBe('30');
    expect(r.body.saleReturn.costTotal).toBe('20'); // ต้นทุนเดิม ไม่ใช่ต้นทุนใหม่
    expect(r.body.saleReturn.refundAmount).toBe('30');
    expect((await balance(p.id)).qty).toBe('13');
    const cur = await admin.get('/api/cash/current');
    expect(cur.body.summary.byType.REFUND).toBe('-30.00');
    // คืนเกินจำนวน
    const over = await admin.post('/api/returns', { idempotencyKey: key(), saleId: sale.body.sale.id, reason: 'x', items: [{ saleItemId: itemP.id, qty: '4', disposition: 'RESTOCK' }] });
    expect(over.status).toBe(409);
    // ของเสีย: ไม่เพิ่มสต็อกขายได้ แต่มี movement
    const dmg = await admin.post('/api/returns', { idempotencyKey: key(), saleId: sale.body.sale.id, reason: 'บุบ', items: [{ saleItemId: itemP.id, qty: '1', disposition: 'DAMAGED' }] });
    expect(dmg.status).toBe(201);
    expect((await balance(p.id)).qty).toBe('13');
    // บิลที่มีการคืนแล้วยกเลิกทั้งบิลไม่ได้
    expect((await admin.post(`/api/sales/${sale.body.sale.id}/void`, { reason: 'x' })).status).toBe(409);
    // รายงานกำไร: ยอดขายสุทธิ 140 - 60 = 80, ต้นทุน (80+10) - 20 (คืนเข้าสต็อก) = 70
    const prof = await admin.get('/api/reports/profit');
    expect(prof.body.totals.netSales).toBe('80.00');
    expect(prof.body.totals.cogs).toBe('70.00');
    expect(prof.body.totals.grossProfit).toBe('10.00');
    expect((await admin.get('/api/inventory/integrity')).body.ok).toBe(true);
  });

  it('คืนสินค้าบิลขายเชื่อ → หักหนี้ก่อน ไม่จ่ายเงินคืน', async () => {
    const p = await createProduct(admin, { retail: '100', opening: { qty: '10', unitCost: '50' } });
    await openSession(admin, '0');
    const c = await admin.post('/api/customers', { name: 'ลูกค้าเชื่อ', creditLimit: '5000' });
    const sale = await sell(admin, [{ productUnitId: p.unitId, qty: '3' }], { customerId: c.body.id, cashTendered: '0', allowCredit: true });
    const r = await admin.post('/api/returns', { idempotencyKey: key(), saleId: sale.body.sale.id, reason: 'คืน', items: [{ saleItemId: sale.body.sale.items[0].id, qty: '1', disposition: 'RESTOCK' }] });
    expect(r.body.saleReturn.creditApplied).toBe('100');
    expect(r.body.saleReturn.refundAmount).toBe('0');
    const rec = await prisma.receivable.findFirstOrThrow({ where: { saleId: sale.body.sale.id } });
    expect(rec.balance.toString()).toBe('200');
  });
});

describe('กะเงินสด ค่าใช้จ่าย และกำไร', () => {
  it('ปิดกะ: เงินที่ควรมี แยกตามประเภท และส่วนต่าง', async () => {
    const p = await createProduct(admin, { retail: '50', opening: { qty: '10', unitCost: '30' } });
    await openSession(admin, '500');
    await sell(admin, [{ productUnitId: p.unitId, qty: '2' }], { cashTendered: '100' });
    await admin.post('/api/cash/movement', { type: 'PAY_IN', amount: '200', note: 'เติมเงินทอน' });
    await admin.post('/api/cash/movement', { type: 'PAY_OUT', amount: '50', note: 'ซื้อน้ำแข็ง' });
    const cats = await admin.get('/api/expenses/categories');
    const ex = await admin.post('/api/expenses', { categoryId: cats.body[0].id, description: 'ค่าส่งของ', amount: '30', paidDate: bangkokToday(), method: 'CASH', fromCashDrawer: true });
    expect(ex.status).toBe(201);
    const close = await admin.post('/api/cash/close', { countedCash: '715' });
    expect(close.status).toBe(200);
    expect(close.body.expectedCash).toBe('720'); // 500 + 100 + 200 - 50 - 30
    expect(close.body.difference).toBe('-5');
    expect(close.body.summary.byType).toMatchObject({ OPENING_FLOAT: '500.00', CASH_SALE: '100.00', PAY_IN: '200.00', PAY_OUT: '-50.00', EXPENSE: '-30.00' });
    expect((await sell(admin, [{ productUnitId: p.unitId, qty: '1' }])).status).toBe(409);
  });

  it('กำไรขั้นต้น/สุทธิ และรายงานค่าใช้จ่าย (ไม่รวมรายการยกเลิก)', async () => {
    const p = await createProduct(admin, { retail: '100', opening: { qty: '10', unitCost: '60' } });
    await openSession(admin);
    await sell(admin, [{ productUnitId: p.unitId, qty: '3' }]);
    const cats = await admin.get('/api/expenses/categories');
    const elec = cats.body.find((c: { name: string }) => c.name === 'ค่าไฟ');
    await admin.post('/api/expenses', { categoryId: elec.id, description: 'ค่าไฟเดือนนี้', amount: '50', paidDate: bangkokToday(), method: 'TRANSFER' });
    const e2 = await admin.post('/api/expenses', { categoryId: elec.id, description: 'บันทึกผิด', amount: '999', paidDate: bangkokToday(), method: 'TRANSFER' });
    await admin.post(`/api/expenses/${e2.body.id}/void`, { reason: 'บันทึกซ้ำ' });
    const prof = await admin.get('/api/reports/profit');
    expect(prof.body.totals).toMatchObject({ netSales: '300.00', cogs: '180.00', grossProfit: '120.00', expenses: '50.00', netProfit: '70.00' });
    const exr = await admin.get('/api/reports/expenses');
    expect(exr.body.byCategory).toEqual([{ category: 'ค่าไฟ', count: 1, amount: '50.00' }]);
    const csv = await admin.get('/api/reports/profit?format=csv');
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text).toContain('กำไรสุทธิ');
    const xlsx = await admin.get('/api/reports/sales-by-product?format=xlsx');
    expect(xlsx.status).toBe(200);
    const dash = await admin.get('/api/reports/dashboard');
    expect(dash.body.today.netSales).toBe('300.00');
  });
});

describe('Offline sync, backup และ restore', () => {
  it('รายการจากคิว offline: ส่งซ้ำได้บิลเดิม และบันทึกประวัติ sync', async () => {
    const p = await createProduct(admin, { opening: { qty: '10', unitCost: '5' } });
    await openSession(admin);
    const body = { idempotencyKey: key(), lines: [{ productUnitId: p.unitId, qty: '2' }], cashTendered: '20', source: 'OFFLINE_SYNC', deviceId: 'pos-1', clientCreatedAt: new Date().toISOString(), expectedTotal: '20.00' };
    const r1 = await admin.post('/api/sales', body);
    const r2 = await admin.post('/api/sales', body);
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(200);
    expect(r2.body.duplicate).toBe(true);
    const hist = await admin.get('/api/sync/history');
    expect(hist.body.map((h: { status: string }) => h.status).sort()).toEqual(['DUPLICATE', 'SUCCESS']);
    // ขัดแย้ง: สต็อกไม่พอ → ตอบ 409 ให้หน้าเว็บแจ้งผู้ใช้
    const conflict = await admin.post('/api/sales', { ...body, idempotencyKey: key(), lines: [{ productUnitId: p.unitId, qty: '50' }], expectedTotal: '500.00', cashTendered: '500' });
    expect(conflict.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect(conflict.status).toBe(409);
  });

  it('สำรองข้อมูล → กู้คืนลงฐานข้อมูลทดสอบ → ข้อมูลตรงกัน', async () => {
    const p = await createProduct(admin, { name: 'น้ำปลาไทย', retail: '25.50', opening: { qty: '12.5', unitCost: '17.123456' } });
    await openSession(admin);
    await sell(admin, [{ productUnitId: p.unitId, qty: '1.5' }]);
    const b = await admin.post('/api/backups');
    expect(b.status).toBe(201);
    expect(b.body.status).toBe('SUCCESS');
    const v = await admin.post(`/api/backups/${b.body.id}/verify`);
    expect(v.status).toBe(200);
    expect(v.body.status).toBe('SUCCESS');
    const restored = new PrismaClient({ datasources: { db: { url: process.env.RESTORE_TEST_DATABASE_URL } } });
    const prod = await restored.product.findUniqueOrThrow({ where: { id: p.id }, include: { balance: true } });
    expect(prod.name).toBe('น้ำปลาไทย');
    expect(prod.balance!.qtyOnHand.toString()).toBe('11');
    expect(prod.balance!.averageCost.toString()).toBe('17.123456');
    expect(await restored.sale.count()).toBe(1);
    await restored.$disconnect();
  });
});
