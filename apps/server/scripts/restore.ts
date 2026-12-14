/**
 * กู้คืนข้อมูลจากไฟล์สำรองลงฐานข้อมูลจริง (ข้อมูลปัจจุบันจะถูกแทนที่ทั้งหมด)
 * ใช้: npm run restore -- <ไฟล์.jsonl.gz> --yes
 * จะสร้าง backup ของข้อมูลปัจจุบันก่อนเสมอ (safety backup)
 */
import path from 'node:path';
import { createBackup, restoreBackup, fingerprint } from '../src/services/backup';
import { prisma } from '../src/db';
import { config } from '../src/config';

const file = process.argv[2];
if (!file || !process.argv.includes('--yes')) {
  console.log('วิธีใช้: npm run restore -- <path/to/gpos-xxxx.jsonl.gz> --yes');
  console.log('คำเตือน: ข้อมูลปัจจุบันในฐานข้อมูลจะถูกแทนที่ด้วยข้อมูลในไฟล์สำรอง');
  process.exit(1);
}
console.log('1/3 สำรองข้อมูลปัจจุบันก่อนกู้คืน...');
const safety = await createBackup('MANUAL', null);
console.log(`    บันทึกที่ ${safety.filePath}`);
console.log('2/3 กู้คืนข้อมูล...');
const r = await restoreBackup(path.resolve(file), config.databaseUrl, { restoreFiles: config.uploadDir });
console.log(`    กู้คืน ${Object.values(r.counts).reduce((a, b) => a + b, 0)} แถว, ไฟล์ ${r.files} ไฟล์`);
console.log('3/3 ตรวจสอบข้อมูล:', await fingerprint(prisma));
await prisma.$disconnect();
console.log('กู้คืนเสร็จสิ้น — ผู้ใช้ทุกคนต้องเข้าสู่ระบบใหม่');
