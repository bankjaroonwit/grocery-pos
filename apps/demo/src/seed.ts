/**
 * ข้อมูลตัวอย่างของเดโม (ปรับจาก apps/server/scripts/seed-demo.ts)
 * สร้างผ่าน service ของ server ตัวจริง แล้วขายตัวอย่างผ่าน API ตัวจริง
 */
import type { PrismaClient } from '@prisma/client';
import { ALL_PERMISSIONS } from '@grocery-pos/shared';
import { seedBase } from '../../server/prisma/seed';
import { hashPassword } from '../../server/src/lib/password';
import { saveProduct } from '../../server/src/services/products';
import type { AuthUser } from '../../server/src/middleware/auth';

export const DEMO_PASSWORD = 'demo1234';

export async function seedDemo(prisma: PrismaClient) {
  await seedBase(prisma);
  const roles = Object.fromEntries((await prisma.role.findMany()).map((r) => [r.code, r.id]));
  const hash = await hashPassword(DEMO_PASSWORD);
  const admin = await prisma.user.create({ data: { username: 'admin', fullName: 'เจ้าของร้าน (เดโม)', passwordHash: hash, roleId: roles.ADMIN } });
  await prisma.user.create({ data: { username: 'cashier', fullName: 'แคชเชียร์ (เดโม)', passwordHash: hash, roleId: roles.CASHIER } });
  await prisma.appSetting.update({
    where: { key: 'shop' },
    data: { value: { name: 'ร้านของชำตัวอย่าง (DEMO)', address: '123 ถ.ตัวอย่าง อ.เมือง', phone: '02-000-0000', promptPayId: '0812345678', receiptFooter: 'ขอบคุณที่ใช้บริการ' } },
  });

  // เดโม: ไม่เปิดหน้าต่างพิมพ์อัตโนมัติหลังขาย (ผู้ชมส่วนใหญ่ไม่มีเครื่องพิมพ์ใบเสร็จ) — กดพิมพ์ซ้ำเองได้
  await prisma.appSetting.update({ where: { key: 'printing' }, data: { value: { autoPrint: false } } });

  const user: AuthUser = { id: admin.id, username: 'admin', fullName: admin.fullName, roleCode: 'ADMIN', roleName: 'ADMIN', permissions: new Set(ALL_PERMISSIONS), sessionId: '' };
  const ctx = { userId: admin.id, ip: 'seed' };
  const unitId = async (name: string) => (await prisma.unit.upsert({ where: { name }, update: {}, create: { name } })).id;
  const cat = async (name: string) => (await prisma.category.upsert({ where: { name }, update: {}, create: { name } })).id;
  const inDays = (n: number) => new Date(Date.now() + n * 86400e3).toISOString().slice(0, 10);

  // name, category, unit, barcode, retail, wholesale, cost, expDays?, caseFactor?, stock
  const items: [string, string, string, string, string, string, string, number | undefined, string | undefined, string][] = [
    ['น้ำดื่ม 600 มล.', 'เครื่องดื่ม', 'ขวด', '8850999000011', '7.00', '6.00', '4.50', 365, '12', '120'],
    ['นมจืด UHT 200 มล.', 'เครื่องดื่ม', 'กล่อง', '8850999000028', '12.00', '11.00', '9.20', 20, undefined, '48'],
    ['กาแฟกระป๋อง 180 มล.', 'เครื่องดื่ม', 'กระป๋อง', '8850999000103', '15.00', '14.00', '11.00', 300, '24', '60'],
    ['บะหมี่กึ่งสำเร็จรูป รสหมูสับ', 'อาหารแห้ง', 'ซอง', '8850999000035', '7.00', '6.50', '5.40', 180, '30', '150'],
    ['ข้าวหอมมะลิ 5 กก.', 'อาหารแห้ง', 'ถุง', '8850999000042', '189.00', '175.00', '150.00', undefined, undefined, '20'],
    ['ปลากระป๋อง ซอสมะเขือเทศ', 'อาหารแห้ง', 'กระป๋อง', '8850999000110', '22.00', '20.00', '16.50', 720, undefined, '40'],
    ['น้ำปลาแท้ 700 มล.', 'เครื่องปรุง', 'ขวด', '8850999000059', '35.00', '32.00', '26.00', 540, undefined, '24'],
    ['น้ำมันพืช 1 ลิตร', 'เครื่องปรุง', 'ขวด', '8850999000127', '55.00', '52.00', '45.00', 400, undefined, '30'],
    ['ไข่ไก่ เบอร์ 2 (แผง 30 ฟอง)', 'ของสด', 'แผง', '8850999000066', '120.00', '115.00', '102.00', 5, undefined, '8'],
    ['สบู่ก้อน 70 กรัม', 'ของใช้', 'ก้อน', '8850999000073', '15.00', '13.00', '10.00', undefined, undefined, '36'],
    ['ผงซักฟอก 800 กรัม', 'ของใช้', 'ถุง', '8850999000080', '65.00', '60.00', '48.00', undefined, undefined, '6'],
    ['ยาสีฟัน 150 กรัม', 'ของใช้', 'หลอด', '8850999000134', '45.00', '42.00', '34.00', undefined, undefined, '18'],
  ];
  for (const [name, category, unitName, barcode, retail, wholesale, cost, expDays, caseFactor, stock] of items) {
    await saveProduct(
      {
        name, sku: null, description: null, categoryId: await cat(category), brandId: null, reorderLevel: '10', trackExpiry: !!expDays, isActive: true,
        units: [
          { unitId: await unitId(unitName), factor: '1', isBase: true, isSaleEnabled: true, isPurchaseDefault: !caseFactor, barcodes: [barcode], generateBarcode: false, prices: [{ tier: 'RETAIL', minQty: '1', price: retail }, { tier: 'WHOLESALE', minQty: '1', price: wholesale }] },
          ...(caseFactor
            ? [{ unitId: await unitId('ลัง'), factor: caseFactor, isBase: false, isSaleEnabled: true, isPurchaseDefault: true, barcodes: [], generateBarcode: true, prices: [{ tier: 'RETAIL' as const, minQty: '1', price: (Number(wholesale) * Number(caseFactor)).toFixed(2) }] }]
            : []),
        ],
        openingStock: { qty: stock, unitCost: cost, lotNo: 'DEMO-OPENING', expDate: expDays ? inDays(expDays) : null },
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
  });
  await prisma.supplier.create({ data: { name: 'บริษัท ค้าส่งตัวอย่าง จำกัด', phone: '021234567', contactName: 'คุณเอ' } });
}
