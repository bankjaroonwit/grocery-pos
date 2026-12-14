/** สร้าง/รีเซ็ตรหัสผ่านบัญชีผู้ดูแลระบบจาก command line (ใช้กรณีลืมรหัสผ่าน Admin) */
import readline from 'node:readline/promises';
import { PrismaClient } from '@prisma/client';
import { hashPassword, passwordPolicy } from '../src/lib/password';

const prisma = new PrismaClient();
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const username = (process.env.ADMIN_USERNAME || (await rl.question('ชื่อผู้ใช้ (a-z0-9): '))).trim().toLowerCase();
const fullName = process.env.ADMIN_FULLNAME || (await rl.question('ชื่อ-นามสกุล: ')) || username;
const password = process.env.ADMIN_PASSWORD || (await rl.question('รหัสผ่าน (อย่างน้อย 8 ตัว): '));
rl.close();
if (!/^[a-z0-9._-]{3,50}$/.test(username) || !passwordPolicy(password)) {
  console.error('ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง');
  process.exit(1);
}
const role = await prisma.role.findUnique({ where: { code: 'ADMIN' } });
if (!role) {
  console.error('ยังไม่ได้ seed ข้อมูลพื้นฐาน: รัน npm run seed ก่อน');
  process.exit(1);
}
const passwordHash = await hashPassword(password);
const user = await prisma.user.upsert({
  where: { username },
  create: { username, fullName, passwordHash, roleId: role.id },
  update: { passwordHash, roleId: role.id, isActive: true, deletedAt: null },
});
await prisma.authSession.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
await prisma.auditLog.create({ data: { userId: null, action: 'ADMIN_CLI_RESET', entityType: 'user', entityId: user.id } });
console.log(`บัญชีผู้ดูแลระบบ "${username}" พร้อมใช้งาน`);
await prisma.$disconnect();
