/**
 * ข้อมูลพื้นฐานที่จำเป็น (idempotent — รันซ้ำได้): บทบาท สิทธิ์ หน่วยนับ หมวดค่าใช้จ่าย ค่าตั้งต้น
 * ไม่สร้างผู้ใช้และไม่มีข้อมูลตัวอย่าง (บัญชี Admin สร้างผ่านหน้าเว็บครั้งแรก หรือ npm run create-admin)
 */
import { PrismaClient } from '@prisma/client';
import { ALL_PERMISSIONS, DEFAULT_ROLE_PERMISSIONS, PERMISSIONS, ROLE_CODES, ROLE_NAMES } from '@grocery-pos/shared';

const prisma = new PrismaClient();

export async function seedBase(db: PrismaClient = prisma) {
  for (const code of ALL_PERMISSIONS) {
    await db.permission.upsert({ where: { code }, create: { code, description: PERMISSIONS[code] }, update: { description: PERMISSIONS[code] } });
  }
  const perms = await db.permission.findMany();
  for (const code of ROLE_CODES) {
    const existing = await db.role.findUnique({ where: { code } });
    if (existing) continue; // ไม่ทับสิทธิ์ที่ Admin ปรับแต่งไว้
    const role = await db.role.create({ data: { code, name: ROLE_NAMES[code], isSystem: true } });
    await db.rolePermission.createMany({
      data: DEFAULT_ROLE_PERMISSIONS[code].map((p) => ({ roleId: role.id, permissionId: perms.find((x) => x.code === p)!.id })),
    });
  }
  // ADMIN ได้สิทธิ์ใหม่ที่เพิ่มเข้ามาในเวอร์ชันถัดไปเสมอ
  const admin = await db.role.findUniqueOrThrow({ where: { code: 'ADMIN' } });
  await db.rolePermission.createMany({ data: perms.map((p) => ({ roleId: admin.id, permissionId: p.id })), skipDuplicates: true });

  for (const [name, allowDecimal] of [['ชิ้น', false], ['ขวด', false], ['กระป๋อง', false], ['ซอง', false], ['ถุง', false], ['กล่อง', false], ['แพ็ค', false], ['ลัง', false], ['โหล', false], ['กิโลกรัม', true], ['ลิตร', true]] as const) {
    await db.unit.upsert({ where: { name }, create: { name, allowDecimal }, update: {} });
  }
  for (const name of ['ค่าไฟ', 'ค่าน้ำ', 'ค่าเช่า', 'ค่าขนส่ง', 'ค่าซ่อมแซม', 'ค่าแรง', 'ค่าใช้จ่ายอื่น ๆ']) {
    await db.expenseCategory.upsert({ where: { name }, create: { name }, update: {} });
  }
  for (const key of ['shop', 'tax', 'printing', 'inventory', 'backup', 'offline']) {
    await db.appSetting.upsert({ where: { key }, create: { key, value: {} }, update: {} });
  }
}

if (/[\\/]seed\.(ts|js)$/.test(process.argv[1] ?? '')) {
  seedBase()
    .then(() => console.log('seed ข้อมูลพื้นฐานเรียบร้อย'))
    .catch((e) => {
      console.error(e);
      process.exit(1);
    })
    .finally(() => prisma.$disconnect());
}
