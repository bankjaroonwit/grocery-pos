/**
 * Backend ของเดโม: โค้ด API ของ server ตัวจริงทั้งหมด (routes/services/Prisma)
 * รันในเบราว์เซอร์บน PostgreSQL แบบ WebAssembly — ไม่มีเครื่อง Server
 */
import { pg, DEMO_DB_NAME } from './pg';
import { createApp } from '../../server/src/app';
import { prisma } from '../../server/src/db';
import { dispatch, type Router } from './shims/express';
import { files, hooks } from './shims/fs';
import { seedDemo, DEMO_PASSWORD } from './seed';
import migrationSql from '../../server/prisma/migrations/20261209111041_init/migration.sql';

export { DEMO_PASSWORD, DEMO_DB_NAME };

const COOKIE_KEY = 'gpos-demo-cookies';
const cookies = new Map<string, string>(JSON.parse(localStorage.getItem(COOKIE_KEY) ?? '[]'));
let app: Router;
let ready: Promise<void> | null = null;

export function init(onStatus?: (msg: string) => void): Promise<void> {
  ready ??= (async () => {
    onStatus?.('กำลังเปิดฐานข้อมูล PostgreSQL ในเบราว์เซอร์…');
    await pg.waitReady;
    // ตั้งค่าเสร็จสมบูรณ์เมื่อมีตาราง demo_files (สร้างเป็นขั้นตอนสุดท้าย) — ถ้าค้างกลางทางให้เริ่มใหม่ทั้งหมด
    const r = await pg.query<{ t: string | null }>(`SELECT to_regclass('public.demo_files')::text AS t`);
    if (!r.rows[0]?.t) {
      onStatus?.('กำลังสร้างฐานข้อมูลและสินค้าตัวอย่าง (ครั้งแรกเท่านั้น)…');
      await pg.exec('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
      await pg.exec(migrationSql);
      await seedDemo(prisma);
      await pg.exec('CREATE TABLE demo_files (path text PRIMARY KEY, data bytea NOT NULL)');
      cookies.clear();
      localStorage.removeItem(COOKIE_KEY);
    }
    const f = await pg.query<{ path: string; data: Uint8Array }>('SELECT path, data FROM demo_files');
    for (const row of f.rows) files.set(row.path, row.data);
    hooks.onWrite = (path, data) => void pg.query('INSERT INTO demo_files (path, data) VALUES ($1, $2) ON CONFLICT (path) DO UPDATE SET data = EXCLUDED.data', [path, data]);
    hooks.onDelete = (path) => void pg.query('DELETE FROM demo_files WHERE path = $1', [path]);
    app = createApp() as unknown as Router;
  })();
  ready.catch(() => (ready = null));
  return ready;
}

let chain: Promise<unknown> = Promise.resolve();

/** ส่งคำขอ API (ทำทีละคำขอ เพราะ PGlite มีการเชื่อมต่อเดียว) */
export async function handle(method: string, url: string, body: unknown): Promise<{ status: number; headers: Record<string, string>; body: string | Uint8Array | null }> {
  await init();
  const run = chain.then(() =>
    dispatch(app, {
      method,
      url: `/api${url}`,
      body,
      cookies,
      headers: { 'x-requested-with': 'grocery-pos', 'user-agent': navigator.userAgent },
    }),
  );
  chain = run.catch(() => undefined);
  const res = await run;
  localStorage.setItem(COOKIE_KEY, JSON.stringify([...cookies]));
  return { status: res.statusCode, headers: res.headers, body: res.body };
}

/** URL รูปที่อัปโหลดไว้ (เก็บในฐานข้อมูลเดโม) */
const urlCache = new Map<string, { data: Uint8Array; url: string }>();
export function uploadUrl(rel: string): string {
  const data = files.get(`/uploads/${rel}`);
  if (!data) return '';
  const hit = urlCache.get(rel);
  if (hit && hit.data === data) return hit.url;
  const url = URL.createObjectURL(new Blob([data as BlobPart]));
  urlCache.set(rel, { data, url });
  return url;
}
