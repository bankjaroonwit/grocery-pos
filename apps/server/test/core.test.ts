import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/db';
import { app, balance, Client, createProduct, createUser, key, login, openSession, resetDb, sell, setupAdmin } from './helpers';
import request from 'supertest';

let admin: Client;
beforeEach(async () => {
  await resetDb();
  admin = await setupAdmin();
});

describe('ความปลอดภัย', () => {
  it('ต้อง login ก่อนใช้ API', async () => {
    const r = await request(app).get('/api/catalog/products');
    expect(r.status).toBe(401);
  });
  it('บล็อกคำขอที่ไม่มี header CSRF', async () => {
    const r = await admin.agent.post('/api/cash/open').send({ openingFloat: '0' });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('CSRF');
  });
  it('รหัสผ่านผิด', async () => {
    const c = new Client();
    expect((await c.post('/api/auth/login', { username: 'admin', password: 'wrong-password' })).status).toBe(401);
  });
  it('รหัสผ่านถูก hash ไม่เก็บ plain text', async () => {
    const u = await prisma.user.findUniqueOrThrow({ where: { username: 'admin' } });
    expect(u.passwordHash.startsWith('scrypt$')).toBe(true);
    expect(u.passwordHash).not.toContain('password123');
  });
  it('RBAC: แคชเชียร์ปรับสต็อก/ดูรายงานกำไรไม่ได้ และไม่เห็นต้นทุน', async () => {
    const p = await createProduct(admin, { opening: { qty: '10', unitCost: '5' } });
    await createUser('cashier', 'CASHIER');
    const c = await login('cashier');
    expect((await c.post('/api/inventory/adjustments', { type: 'LOSS', reason: 'x', items: [{ productId: p.id, qty: '1' }] })).status).toBe(403);
    expect((await c.get('/api/reports/profit')).status).toBe(403);
    const prod = await c.get(`/api/catalog/products/${p.id}`);
    expect(prod.status).toBe(200);
    expect(prod.body.balance.averageCost).toBeUndefined();
  });
  it('แคชเชียร์ให้ส่วนลด/แก้ราคาไม่ได้ถ้าไม่มีสิทธิ์', async () => {
    const p = await createProduct(admin, { opening: { qty: '10', unitCost: '5' } });
    await openSession(admin);
    await createUser('cashier', 'CASHIER');
    const c = await login('cashier');
    const r = await sell(c, [{ productUnitId: p.unitId, qty: '1' }], { billDiscount: '1' });
    expect(r.status).toBe(403);
  });
  it('ตั้งค่า Admin ครั้งแรกได้ครั้งเดียว', async () => {
    const r = await new Client().post('/api/setup/admin', { username: 'hacker', fullName: 'x', password: 'password123' });
    expect(r.status).toBe(409);
  });
});

describe('สินค้าและบาร์โค้ด', () => {
  it('เพิ่มสินค้า + หลายหน่วย + ยอดยกมา', async () => {
    const p = await createProduct(admin, { barcode: '8850000000011', caseFactor: '12', opening: { qty: '24', unitCost: '8' } });
    expect(p.caseUnitId).toBeTruthy();
    expect(await balance(p.id)).toEqual({ qty: '24', avg: '8' });
    const mv = await prisma.stockMovement.findMany({ where: { productId: p.id } });
    expect(mv).toHaveLength(1);
    expect(mv[0].type).toBe('OPENING');
  });
  it('ค้นหาจากบาร์โค้ด', async () => {
    const p = await createProduct(admin, { barcode: '8850000000028' });
    const r = await admin.get('/api/catalog/products/lookup?code=8850000000028');
    expect(r.status).toBe(200);
    expect(r.body.product.id).toBe(p.id);
    expect(r.body.productUnitId).toBe(p.unitId);
  });
  it('บาร์โค้ดซ้ำถูกปฏิเสธ', async () => {
    await createProduct(admin, { barcode: '8850000000035' });
    await expect(createProduct(admin, { barcode: '8850000000035' })).rejects.toThrow(/DUPLICATE_BARCODE/);
  });
  it('เพิ่มบาร์โค้ดใหม่/สร้างบาร์โค้ดอัตโนมัติ', async () => {
    const p = await createProduct(admin);
    const r1 = await admin.post(`/api/catalog/products/${p.id}/barcodes`, { productUnitId: p.unitId, code: '1234567890' });
    expect(r1.status).toBe(201);
    const r2 = await admin.post(`/api/catalog/products/${p.id}/barcodes`, { productUnitId: p.unitId });
    expect(r2.status).toBe(201);
    expect(r2.body.code).toMatch(/^20\d{11}$/);
    const dup = await admin.post(`/api/catalog/products/${p.id}/barcodes`, { productUnitId: p.unitId, code: '1234567890' });
    expect(dup.status).toBe(409);
  });
  it('เปลี่ยนราคาเก็บประวัติ', async () => {
    const p = await createProduct(admin, { retail: '10.00' });
    const body = { ...p.body, units: p.body.units.map((u: Record<string, unknown>) => ({ unitId: u.unitId, factor: String(u.factor), isBase: u.isBase, barcodes: [], prices: [{ tier: 'RETAIL', minQty: '1', price: '12.00' }] })) };
    const r = await admin.put(`/api/catalog/products/${p.id}`, { name: body.name, sku: body.sku, units: body.units });
    expect(r.status).toBe(200);
    const hist = await admin.get(`/api/catalog/products/${p.id}/price-history`);
    expect(hist.body).toHaveLength(2);
    expect(hist.body.filter((h: { effectiveTo: string | null }) => h.effectiveTo === null)[0].price).toBe('12');
  });
});

describe('การขาย', () => {
  it('ขายปกติ ตัดสต็อก สร้าง movement และบันทึกต้นทุน ณ เวลาขาย', async () => {
    const p = await createProduct(admin, { retail: '15.00', opening: { qty: '10', unitCost: '9' } });
    await openSession(admin);
    const r = await sell(admin, [{ productUnitId: p.unitId, qty: '3' }], { cashTendered: '50' });
    expect(r.status).toBe(201);
    expect(r.body.sale.total).toBe('45');
    expect(r.body.sale.changeAmount).toBe('5');
    expect(r.body.sale.items[0].unitCostSnapshot).toBe('9');
    expect(r.body.sale.items[0].costTotal).toBe('27');
    expect((await balance(p.id)).qty).toBe('7');
    const mv = await prisma.stockMovement.findMany({ where: { productId: p.id, type: 'SALE' } });
    expect(mv).toHaveLength(1);
    expect(mv[0].qtyChange.toString()).toBe('-3');
  });

  it('ขายหลายรายการ + หลายหน่วย (ลัง → ชิ้น)', async () => {
    const a = await createProduct(admin, { retail: '10', caseFactor: '12', casePrice: '110', opening: { qty: '30', unitCost: '7' } });
    const b = await createProduct(admin, { retail: '20', opening: { qty: '5', unitCost: '12' } });
    await openSession(admin);
    const r = await sell(admin, [{ productUnitId: a.caseUnitId!, qty: '2' }, { productUnitId: a.unitId, qty: '1' }, { productUnitId: b.unitId, qty: '2' }]);
    expect(r.status).toBe(201);
    expect(r.body.sale.total).toBe('270'); // 220 + 10 + 40
    expect((await balance(a.id)).qty).toBe('5'); // 30 - 24 - 1
    expect((await balance(b.id)).qty).toBe('3');
  });

  it('ชำระเงินโอน (ต้องยืนยันสลิป) และหลายช่องทางในบิลเดียว', async () => {
    const p = await createProduct(admin, { retail: '100', opening: { qty: '10', unitCost: '50' } });
    await openSession(admin);
    const noVerify = await admin.post('/api/sales', { idempotencyKey: key(), lines: [{ productUnitId: p.unitId, qty: '1' }], transfers: [{ amount: '100' }] });
    expect(noVerify.status).toBe(400);
    const r = await admin.post('/api/sales', {
      idempotencyKey: key(), lines: [{ productUnitId: p.unitId, qty: '3' }],
      transfers: [{ amount: '120', reference: 'SLIP1', verified: true }], cashTendered: '200',
    });
    expect(r.status).toBe(201);
    const s = r.body.sale;
    expect(s.paidAmount).toBe('300');
    expect(s.changeAmount).toBe('20');
    const pays = s.payments.map((x: { method: string; amount: string; verifiedById: string | null }) => [x.method, x.amount, !!x.verifiedById]).sort();
    expect(pays).toEqual([['CASH', '180', false], ['TRANSFER', '120', true]]);
  });

  it('จ่ายไม่ครบและไม่ได้เลือกขายเชื่อ → ปฏิเสธ', async () => {
    const p = await createProduct(admin, { retail: '100', opening: { qty: '10', unitCost: '50' } });
    await openSession(admin);
    const r = await sell(admin, [{ productUnitId: p.unitId, qty: '1' }], { cashTendered: '50' });
    expect(r.status).toBe(400);
    expect((await balance(p.id)).qty).toBe('10');
  });

  it('สินค้าไม่พอ → rollback ทั้งบิล (รายการแรกไม่ถูกตัด)', async () => {
    const a = await createProduct(admin, { opening: { qty: '10', unitCost: '5' } });
    const b = await createProduct(admin, { opening: { qty: '1', unitCost: '5' } });
    await openSession(admin);
    const r = await sell(admin, [{ productUnitId: a.unitId, qty: '2' }, { productUnitId: b.unitId, qty: '5' }]);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect((await balance(a.id)).qty).toBe('10');
    expect(await prisma.sale.count()).toBe(0);
    expect(await prisma.stockMovement.count({ where: { type: 'SALE' } })).toBe(0);
    expect(await prisma.cashMovement.count({ where: { type: 'CASH_SALE' } })).toBe(0);
  });

  it('ต้องเปิดกะก่อนขาย', async () => {
    const p = await createProduct(admin, { opening: { qty: '10', unitCost: '5' } });
    const r = await sell(admin, [{ productUnitId: p.unitId, qty: '1' }]);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('NO_OPEN_SESSION');
  });

  it('ส่งคำขอซ้ำ (idempotency key เดิม) ไม่สร้างบิลซ้ำ', async () => {
    const p = await createProduct(admin, { opening: { qty: '10', unitCost: '5' } });
    await openSession(admin);
    const body = { idempotencyKey: key(), lines: [{ productUnitId: p.unitId, qty: '1' }], cashTendered: '10' };
    const [r1, r2, r3] = await Promise.all([admin.post('/api/sales', body), admin.post('/api/sales', body), admin.post('/api/sales', body)]);
    const ids = new Set([r1.body.sale.id, r2.body.sale.id, r3.body.sale.id]);
    expect(ids.size).toBe(1);
    expect(await prisma.sale.count()).toBe(1);
    expect((await balance(p.id)).qty).toBe('9');
    expect([r1, r2, r3].filter((r) => r.body.duplicate).length).toBe(2);
  });

  it('ยอดรวมเปลี่ยน (ราคาไม่ตรงกับหน้าจอ) → แจ้ง conflict', async () => {
    const p = await createProduct(admin, { retail: '10', opening: { qty: '10', unitCost: '5' } });
    await openSession(admin);
    const r = await sell(admin, [{ productUnitId: p.unitId, qty: '1' }], { expectedTotal: '9.00' });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('PRICE_CHANGED');
  });

  it('ขายพร้อมกันหลายรายการ (concurrent) ไม่ทำให้สต็อกติดลบหรือคลาดเคลื่อน', async () => {
    const p = await createProduct(admin, { opening: { qty: '10', unitCost: '5' } });
    await openSession(admin);
    const results = await Promise.all(Array.from({ length: 15 }, () => sell(admin, [{ productUnitId: p.unitId, qty: '1' }])));
    const ok = results.filter((r) => r.status === 201).length;
    expect(ok).toBe(10);
    expect(results.filter((r) => r.status === 409).length).toBe(5);
    expect((await balance(p.id)).qty).toBe('0');
    const integrity = await admin.get('/api/inventory/integrity');
    expect(integrity.body.ok).toBe(true);
  });

  it('ยกเลิกบิล คืนสต็อกเข้าล็อตเดิม และหักเงินสดออกจากกะ', async () => {
    const p = await createProduct(admin, { retail: '10', opening: { qty: '10', unitCost: '5' } });
    await openSession(admin, '0');
    const r = await sell(admin, [{ productUnitId: p.unitId, qty: '4' }], { cashTendered: '40' });
    const v = await admin.post(`/api/sales/${r.body.sale.id}/void`, { reason: 'ลูกค้ายกเลิก' });
    expect(v.status).toBe(200);
    expect(v.body.status).toBe('VOIDED');
    expect(await balance(p.id)).toEqual({ qty: '10', avg: '5' });
    const cur = await admin.get('/api/cash/current');
    expect(cur.body.summary.expectedCash).toBe('0.00');
    const again = await admin.post(`/api/sales/${r.body.sale.id}/void`, { reason: 'x' });
    expect(again.status).toBe(409);
  });

  it('ราคาส่งตามประเภทลูกค้า + โปรโมชั่น (ไม่ซ้อนกัน)', async () => {
    const p = await createProduct(admin, { retail: '10', wholesale: '8', opening: { qty: '100', unitCost: '5' } });
    await openSession(admin);
    const cust = await admin.post('/api/customers', { name: 'ร้านค้าส่ง', type: 'WHOLESALE' });
    const w = await sell(admin, [{ productUnitId: p.unitId, qty: '10' }], { customerId: cust.body.id });
    expect(w.body.sale.total).toBe('80');
    expect(w.body.sale.priceTier).toBe('WHOLESALE');
    const promo = await admin.post('/api/promotions', { name: 'ซื้อ 2 แถม 1', type: 'BUY_X_GET_Y', buyQty: '2', getQty: '1', tier: 'RETAIL', startAt: new Date(Date.now() - 3600e3).toISOString(), productIds: [p.id] });
    expect(promo.status).toBe(201);
    const overlap = await admin.post('/api/promotions', { name: 'ลด 5%', type: 'PERCENT_OFF', value: '5', startAt: new Date(Date.now() - 3600e3).toISOString(), productIds: [p.id] });
    expect(overlap.status).toBe(409);
    expect(overlap.body.error.code).toBe('PROMOTION_OVERLAP');
    const s = await sell(admin, [{ productUnitId: p.unitId, qty: '3' }]);
    expect(s.body.sale.total).toBe('20');
    expect(s.body.sale.items[0].promotionName).toBe('ซื้อ 2 แถม 1');
  });
});

describe('ลูกหนี้ / ขายเชื่อ', () => {
  async function creditSetup() {
    const p = await createProduct(admin, { retail: '100', opening: { qty: '100', unitCost: '60' } });
    await openSession(admin, '0');
    const c = await admin.post('/api/customers', { name: 'คุณสมชาย', phone: '0812345678', creditLimit: '1000' });
    return { p, customerId: c.body.id as string };
  }

  it('ขายเชื่อ + ชำระบางส่วน: ลูกหนี้เฉพาะยอดที่ยังไม่จ่าย', async () => {
    const { p, customerId } = await creditSetup();
    const r = await sell(admin, [{ productUnitId: p.unitId, qty: '5' }], { customerId, cashTendered: '200', allowCredit: true });
    expect(r.status).toBe(201);
    expect(r.body.sale.creditAmount).toBe('300');
    expect(r.body.sale.receivable.balance).toBe('300');
  });

  it('ขายเชื่อเกินวงเงิน → ปฏิเสธ', async () => {
    const { p, customerId } = await creditSetup();
    const r = await sell(admin, [{ productUnitId: p.unitId, qty: '11' }], { customerId, cashTendered: '0', allowCredit: true });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('CREDIT_LIMIT_EXCEEDED');
  });

  it('รับชำระหนี้บางส่วนและเต็มจำนวน โดยไม่สร้างยอดขายใหม่', async () => {
    const { p, customerId } = await creditSetup();
    await sell(admin, [{ productUnitId: p.unitId, qty: '5' }], { customerId, cashTendered: '0', allowCredit: true });
    const salesBefore = await prisma.sale.count();
    const r1 = await admin.post('/api/receivables/collect', { customerId, amount: '200', method: 'CASH' });
    expect(r1.status).toBe(201);
    expect(r1.body.outstandingAfter).toBe('300.00');
    const over = await admin.post('/api/receivables/collect', { customerId, amount: '301', method: 'CASH' });
    expect(over.status).toBe(400);
    const noSlip = await admin.post('/api/receivables/collect', { customerId, amount: '300', method: 'TRANSFER' });
    expect(noSlip.status).toBe(400);
    const r2 = await admin.post('/api/receivables/collect', { customerId, amount: '300', method: 'TRANSFER', verified: true, reference: 'slip' });
    expect(r2.status).toBe(201);
    expect(r2.body.outstandingAfter).toBe('0.00');
    expect(await prisma.sale.count()).toBe(salesBefore);
    const rec = await prisma.receivable.findFirstOrThrow({ where: { customerId } });
    expect(rec.status).toBe('PAID');
    // รายงาน: ยอดขายวันนี้ยังเป็น 500 ไม่ใช่ 1000
    const prof = await admin.get('/api/reports/profit');
    expect(prof.body.totals.netSales).toBe('500.00');
    const pay = await admin.get('/api/reports/payments');
    expect(pay.body.salesCredit).toBe('500.00');
    expect(pay.body.debtCollectedCash).toBe('200.00');
    expect(pay.body.debtCollectedTransfer).toBe('300.00');
    // เงินสดในลิ้นชัก: รับชำระหนี้ 200
    const cur = await admin.get('/api/cash/current');
    expect(cur.body.summary.byType.DEBT_COLLECTION).toBe('200.00');
    expect(cur.body.summary.expectedCash).toBe('200.00');
  });
});

describe('Print service', () => {
  it('ส่ง ESC/POS ไปเครื่องพิมพ์ LAN ผ่าน server (โหมด NETWORK)', async () => {
    const net = await import('node:net');
    const received: Buffer[] = [];
    const fake = net.createServer((s) => s.on('data', (d) => received.push(d)));
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', () => r()));
    const port = (fake.address() as { port: number }).port;
    await admin.put('/api/settings/printing', { paperWidth: 58, mode: 'NETWORK', networkHost: '127.0.0.1', networkPort: port, agentUrl: '', autoPrint: true, showLogo: false, openCashDrawer: false });
    const bytes = Buffer.from([0x1b, 0x40, 0x1d, 0x76, 0x30, 0x00]);
    const r = await admin.post('/api/print/raw', { data: bytes.toString('base64') });
    expect(r.status).toBe(200);
    await new Promise((res) => setTimeout(res, 100));
    fake.close();
    expect(Buffer.concat(received).equals(bytes)).toBe(true);
  });
});
