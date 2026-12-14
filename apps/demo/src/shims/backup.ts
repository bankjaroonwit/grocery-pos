/** แทน services/backup ของ server: การสำรองไฟล์ต้องใช้ดิสก์ของเครื่อง Server จึงใช้ไม่ได้ในเดโม */
import { prisma } from '../../../server/src/db';
import { AppError } from '../../../server/src/lib/errors';

const notInDemo = () => new AppError(400, 'DEMO_UNSUPPORTED', 'การสำรอง/กู้คืนข้อมูลใช้ได้ในระบบจริงที่ติดตั้งในร้าน (เดโมเก็บข้อมูลในเบราว์เซอร์นี้เท่านั้น)');

export const BACKUP_TABLES: string[] = [];
export async function createBackup(): Promise<never> {
  throw notInDemo();
}
export async function restoreBackup(): Promise<never> {
  throw notInDemo();
}
export async function verifyBackup(): Promise<never> {
  throw notInDemo();
}
export async function fingerprint() {
  return {};
}
export async function cleanupOldBackups() {}
export async function backupTick() {}
export async function backupHealth() {
  const last = await prisma.backupLog.findFirst({ orderBy: { startedAt: 'desc' } });
  return { last, lastSuccess: null, warning: 'โหมดเดโม: ข้อมูลอยู่ในเบราว์เซอร์นี้เท่านั้น ไม่มีการสำรองข้อมูล' };
}
