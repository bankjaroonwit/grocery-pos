import EmbeddedPostgres from 'embedded-postgres';
import fs from 'node:fs';
import path from 'node:path';

/**
 * PostgreSQL แบบฝังตัว (binary จริงของ PostgreSQL 17) สำหรับพัฒนา/ทดสอบบนเครื่องที่ไม่มี Docker
 * ใช้ในงาน production ไม่ได้ — production ใช้ Docker Compose (postgres:17)
 */
export async function startEmbeddedPg(opts: { dir: string; port: number; databases: string[]; fresh?: boolean }) {
  const dir = path.resolve(opts.dir);
  if (opts.fresh && fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  const exists = fs.existsSync(path.join(dir, 'PG_VERSION'));
  const pg = new EmbeddedPostgres({
    databaseDir: dir,
    user: 'postgres',
    password: 'postgres',
    port: opts.port,
    persistent: true,
    onLog: () => {},
    onError: (e) => console.error('[pg]', e),
    postgresFlags: ['-c', 'timezone=UTC'],
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
  });
  if (!exists) await pg.initialise();
  await pg.start();
  for (const db of opts.databases) {
    try {
      await pg.createDatabase(db);
    } catch {
      /* มีอยู่แล้ว */
    }
  }
  return pg;
}
