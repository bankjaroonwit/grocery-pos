/** Server สำหรับ E2E: PostgreSQL ฝังตัวแยก (ล้างใหม่ทุกครั้ง) + migrate + ข้อมูลตัวอย่าง + API/เว็บที่พอร์ต 3100 */
import { execSync } from 'node:child_process';
import path from 'node:path';
import { startEmbeddedPg } from './embedded-pg';

const PG_PORT = 54331;
const url = `postgresql://postgres:postgres@localhost:${PG_PORT}/grocery_pos_e2e?schema=public`;
const pg = await startEmbeddedPg({ dir: '.e2e-db', port: PG_PORT, databases: ['grocery_pos_e2e'], fresh: true });
const env = { ...process.env, DATABASE_URL: url, NODE_ENV: 'development', PORT: '3100', SESSION_SECRET: 'e2e-secret-e2e-secret-e2e', WEB_DIST_DIR: path.resolve('../web/dist'), UPLOAD_DIR: './.e2e-db/uploads', BACKUP_DIR: './.e2e-db/backups', DEMO_PASSWORD: 'e2e-pass-1234' };
execSync('npx prisma migrate deploy', { env, stdio: 'inherit' });
execSync('npx tsx scripts/seed-demo.ts', { env, stdio: 'inherit' });
Object.assign(process.env, env);
await import('../src/index');
process.on('exit', () => { pg.stop(); });
