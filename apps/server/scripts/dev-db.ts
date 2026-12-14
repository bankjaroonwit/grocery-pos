import { startEmbeddedPg } from './embedded-pg';

const port = Number(process.env.DEV_PG_PORT ?? 5433);
const pg = await startEmbeddedPg({ dir: '.dev-db', port, databases: ['grocery_pos'] });
console.log(`PostgreSQL (dev) พร้อมใช้งานที่ postgresql://postgres:postgres@localhost:${port}/grocery_pos`);
console.log('กด Ctrl+C เพื่อหยุด');
const stop = async () => {
  await pg.stop();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
setInterval(() => {}, 1 << 30);
