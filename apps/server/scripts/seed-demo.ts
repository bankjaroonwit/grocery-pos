/**
 * ข้อมูลตัวอย่างสำหรับ "พัฒนา/ทดสอบ/สาธิต" เท่านั้น — ห้ามใช้กับฐานข้อมูลจริงของร้าน
 * จะไม่ทำงานเมื่อ NODE_ENV=production หรือเมื่อมีบิลขายในระบบแล้ว
 * สร้างผู้ใช้ทดสอบ: admin / cashier (รหัสผ่านอ่านจาก DEMO_PASSWORD หรือค่าเริ่มต้นสำหรับ dev ด้านล่าง)
 */
import { PrismaClient } from '@prisma/client';
import { seedBase } from '../prisma/seed';
import { hashPassword } from '../src/lib/password';
import { saveProduct } from '../src/services/products';
import type { AuthUser } from '../src/middleware/auth';
import { ALL_PERMISSIONS } from '@grocery-pos/shared';

if (process.env.NODE_ENV === 'production') {
  console.error('seed:demo ห้ามรันใน production');
  process.exit(1);
}
const prisma = new PrismaClient();
await seedBase(prisma);
if ((await prisma.sale.count()) > 0) {
  console.error('มีข้อมูลการขายอยู่แล้ว — ไม่เพิ่มข้อมูลตัวอย่าง');
  process.exit(1);
}
const password = process.env.DEMO_PASSWORD || 'demo-pass-1234';
const roles = Object.fromEntries((await prisma.role.findMany()).map((r) => [r.code, r.id]));
const admin = await prisma.user.upsert({ where: { username: 'admin' }, update: {}, create: { username: 'admin', fullName: 'ผู้ดูแลระบบ (ทดสอบ)', passwordHash: await hashPassword(password), roleId: roles.ADMIN } });
await prisma.user.upsert({ where: { username: 'cashier' }, update: {}, create: { username: 'cashier', fullName: 'แคชเชียร์ (ทดสอบ)', passwordHash: await hashPassword(password), roleId: roles.CASHIER } });
await prisma.appSetting.update({ where: { key: 'shop' }, data: { value: { name: 'ร้านของชำตัวอย่าง (DEMO)', address: '123 ถ.ตัวอย่าง อ.เมือง', phone: '02-000-0000', promptPayId: '0812345678', receiptFooter: 'ขอบคุณที่ใช้บริการ' } } });

const user: AuthUser = { id: admin.id, username: 'admin', fullName: admin.fullName, roleCode: 'ADMIN', roleName: 'ADMIN', permissions: new Set(ALL_PERMISSIONS), sessionId: '' };
const ctx = { userId: admin.id, ip: 'seed' };
const unit = async (name: string) => (await prisma.unit.findUniqueOrThrow({ where: { name } })).id;
const cat = async (name: string) => (await prisma.category.upsert({ where: { name }, update: {}, create: { name } })).id;
const inDays = (n: number) => new Date(Date.now() + n * 86400e3).toISOString().slice(0, 10);

const items: [string, string, string, string, string, string, string, number?, string?][] = [
  // name, category, unit, barcode, retail, wholesale, cost, expDays?, caseFactor
  ['น้ำดื่ม 600 มล.', 'เครื่องดื่ม', 'ขวด', '8850999000015', '7.00', '6.00', '4.50', 365, '12'],
  ['นมจืด UHT 200 มล.', 'เครื่องดื่ม', 'กล่อง', '8850999000022', '12.00', '11.00', '9.20', 20],
  ['บะหมี่กึ่งสำเร็จรูป รสหมูสับ', 'อาหารแห้ง', 'ซอง', '8850999000039', '7.00', '6.50', '5.40', 180, '30'],
  ['ข้าวหอมมะลิ 5 กก.', 'อาหารแห้ง', 'ถุง', '8850999000046', '189.00', '175.00', '150.00'],
  ['น้ำปลาแท้ 700 มล.', 'เครื่องปรุง', 'ขวด', '8850999000053', '35.00', '32.00', '26.00', 540],
  ['ไข่ไก่ เบอร์ 2 (แผง 30 ฟอง)', 'ของสด', 'แผง', '8850999000060', '120.00', '115.00', '102.00', 7],
  ['สบู่ก้อน 70 กรัม', 'ของใช้', 'ก้อน', '8850999000077', '15.00', '13.00', '10.00'],
  ['ผงซักฟอก 800 กรัม', 'ของใช้', 'ถุง', '8850999000084', '65.00', '60.00', '48.00'],
];
for (const [name, category, unitName, barcode, retail, wholesale, cost, expDays, caseFactor] of items) {
  const baseUnitId = await prisma.unit.upsert({ where: { name: unitName }, update: {}, create: { name: unitName } }).then((u) => u.id);
  await saveProduct(
    {
      name, sku: null, description: null, categoryId: await cat(category), brandId: null, reorderLevel: '10', trackExpiry: !!expDays, isActive: true,
      units: [
        { unitId: baseUnitId, factor: '1', isBase: true, isSaleEnabled: true, isPurchaseDefault: !caseFactor, barcodes: [barcode], generateBarcode: false, prices: [{ tier: 'RETAIL', minQty: '1', price: retail }, { tier: 'WHOLESALE', minQty: '1', price: wholesale }] },
        ...(caseFactor ? [{ unitId: await unit('ลัง'), factor: caseFactor, isBase: false, isSaleEnabled: true, isPurchaseDefault: true, barcodes: [], generateBarcode: true, prices: [{ tier: 'RETAIL' as const, minQty: '1', price: (Number(wholesale) * Number(caseFactor)).toFixed(2) }] }] : []),
      ],
      openingStock: { qty: '50', unitCost: cost, lotNo: 'DEMO-OPENING', expDate: expDays ? inDays(expDays) : null },
    },
    user,
    ctx,
  );
}
await prisma.customer.createMany({
  data: [
    { name: 'คุณสมศรี (ลูกค้าประจำ)', phone: '0811111111', type: 'RETAIL', creditLimit: '2000', creditDays: 15 },
    { name: 'ร้านป้าแดง (ค้าส่ง)', phone: '0822222222', type: 'WHOLESALE', creditLimit: '20000', creditDays: 30 },
  ],
  skipDuplicates: true,
});
await prisma.supplier.create({ data: { name: 'บริษัท ค้าส่งตัวอย่าง จำกัด', phone: '021234567', contactName: 'คุณเอ' } });
console.log(`สร้างข้อมูลตัวอย่างแล้ว: ผู้ใช้ admin / cashier (รหัสผ่าน DEMO_PASSWORD หรือ ${password === 'demo-pass-1234' ? 'ค่าเริ่มต้นของ dev' : 'ที่กำหนด'})`);
await prisma.$disconnect();
