import { createApp } from './app';
import { config } from './config';
import { prisma } from './db';
import { backupTick } from './services/backup';

process.env.TZ = process.env.TZ || 'Asia/Bangkok';

const app = createApp();
const server = app.listen(config.port, config.host, () => {
  console.log(`[grocery-pos] API พร้อมใช้งานที่ http://${config.host}:${config.port} (${config.nodeEnv})`);
});

// ตรวจเวลาสำรองข้อมูลอัตโนมัติทุกนาที
const timer = setInterval(() => backupTick().catch((e) => console.error('[backup]', e)), 60_000);

async function shutdown() {
  clearInterval(timer);
  server.close();
  await prisma.$disconnect();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
