import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from '../db';
import { config } from '../config';
import { getSetting } from '../lib/settings';
import { bangkokToday } from '../lib/dates';

/**
 * Backup แบบ logical (JSON Lines + gzip) ของทุกตารางธุรกิจ + ไฟล์อัปโหลด
 * - อ่านใน transaction REPEATABLE READ → ได้ snapshot ที่สอดคล้องกันทั้งฐานข้อมูล
 * - กู้คืนได้ด้วย restoreBackup() ไปยังฐานข้อมูลที่ migrate แล้ว (เวอร์ชัน migration ต้องตรงกัน)
 * - ไม่สำรอง auth_sessions (ผู้ใช้ต้อง login ใหม่หลังกู้คืน)
 * สำหรับ Docker ยังมี pg_dump รายวันอีกชั้น (ดู docker/backup.sh)
 */
export const BACKUP_TABLES = [
  'roles', 'permissions', 'role_permissions', 'users',
  'categories', 'units', 'brands', 'products', 'product_units', 'barcodes', 'product_prices', 'inventory_balances',
  'suppliers', 'purchase_orders', 'purchase_items', 'goods_receipts', 'goods_receipt_items',
  'stock_lots', 'stock_movements', 'stock_adjustments', 'stock_adjustment_items', 'stock_counts', 'stock_count_items',
  'supplier_invoices', 'supplier_payments',
  'customers', 'cash_sessions', 'cash_movements',
  'sales', 'sale_items', 'sale_item_lot_allocations', 'payments', 'receivables', 'receivable_transactions',
  'sale_returns', 'sale_return_items', 'refunds',
  'expense_categories', 'expenses',
  'promotions', 'promotion_products', 'promotion_categories',
  'audit_logs', 'app_settings', 'document_sequences', 'sync_queue', 'backup_logs',
] as const;

const FORMAT = 'grocery-pos-backup';
const BATCH = 2000;

async function migrations(db: PrismaClient | Prisma.TransactionClient): Promise<string[]> {
  const rows = await db.$queryRaw<{ migration_name: string }[]>`
    SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`;
  return rows.map((r) => r.migration_name);
}

async function listFiles(dir: string, base = dir): Promise<string[]> {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await listFiles(p, base)));
    else out.push(path.relative(base, p).split(path.sep).join('/'));
  }
  return out;
}

function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}

export async function createBackup(kind: 'AUTO' | 'MANUAL', userId: string | null) {
  const log = await prisma.backupLog.create({ data: { kind, status: 'RUNNING', userId } });
  await fsp.mkdir(config.backupDir, { recursive: true });
  const stamp = new Date(Date.now() + 7 * 3600e3).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const file = path.join(config.backupDir, `gpos-${stamp}-${kind.toLowerCase()}.jsonl.gz`);
  try {
    const gz = zlib.createGzip({ level: 6 });
    const out = fs.createWriteStream(file);
    gz.pipe(out);
    const write = (obj: unknown) =>
      new Promise<void>((resolve) => {
        if (gz.write(JSON.stringify(obj) + '\n')) resolve();
        else gz.once('drain', () => resolve());
      });
    const writeRaw = (line: string) =>
      new Promise<void>((resolve) => {
        if (gz.write(line + '\n')) resolve();
        else gz.once('drain', () => resolve());
      });
    const counts: Record<string, number> = {};
    await prisma.$transaction(
      async (tx) => {
        await write({ format: FORMAT, version: 1, createdAt: new Date().toISOString(), migrations: await migrations(tx) });
        for (const table of BACKUP_TABLES) {
          await write({ table });
          let offset = 0;
          counts[table] = 0;
          for (;;) {
            // เก็บเป็นข้อความ JSON ดิบจาก PostgreSQL เพื่อไม่ให้ตัวเลข NUMERIC ผ่าน float ของ JavaScript
            const rows = await tx.$queryRawUnsafe<{ j: string }[]>(
              `SELECT row_to_json(t)::text j FROM "${table}" t ORDER BY ctid LIMIT ${BATCH} OFFSET ${offset}`,
            );
            for (const r of rows) await writeRaw(`{"r":${r.j}}`);
            counts[table] += rows.length;
            if (rows.length < BATCH) break;
            offset += BATCH;
          }
        }
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30 * 60 * 1000, maxWait: 30_000 },
    );
    for (const rel of await listFiles(config.uploadDir)) {
      const data = await fsp.readFile(path.join(config.uploadDir, rel));
      await write({ file: rel, data: data.toString('base64') });
    }
    await write({ end: true, counts });
    gz.end();
    await new Promise<void>((resolve, reject) => out.on('finish', () => resolve()).on('error', reject));

    const stat = await fsp.stat(file);
    const checksum = await sha256File(file);
    const backup = await getSetting('backup');
    let message = `ตาราง ${Object.keys(counts).length} ตาราง, ${Object.values(counts).reduce((a, b) => a + b, 0)} แถว`;
    if (backup.extraCopyDir) {
      try {
        await fsp.mkdir(backup.extraCopyDir, { recursive: true });
        await fsp.copyFile(file, path.join(backup.extraCopyDir, path.basename(file)));
        message += ` | คัดลอกไปที่ ${backup.extraCopyDir} แล้ว`;
      } catch (e) {
        message += ` | คัดลอกไปปลายทางสำรองไม่สำเร็จ: ${(e as Error).message}`;
      }
    }
    return prisma.backupLog.update({
      where: { id: log.id },
      data: { status: 'SUCCESS', filePath: file, sizeBytes: BigInt(stat.size), checksum, message, finishedAt: new Date() },
    });
  } catch (e) {
    await fsp.rm(file, { force: true });
    await prisma.backupLog.update({ where: { id: log.id }, data: { status: 'FAILED', message: (e as Error).message, finishedAt: new Date() } });
    throw e;
  }
}

async function* readBackup(file: string): AsyncGenerator<Record<string, unknown>> {
  const rl = readline.createInterface({ input: fs.createReadStream(file).pipe(zlib.createGunzip()), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    // แถวข้อมูล: เก็บ JSON ดิบไว้ (ไม่ parse) เพื่อรักษาความแม่นยำของตัวเลข
    if (line.startsWith('{"r":')) yield { raw: line.slice(5, -1) };
    else yield JSON.parse(line) as Record<string, unknown>;
  }
}

function sortCategories(rows: { id: string; parent_id: string | null }[]) {
  const out: typeof rows = [];
  const done = new Set<string>();
  let pending = rows;
  while (pending.length) {
    const next = pending.filter((r) => !r.parent_id || done.has(r.parent_id));
    if (!next.length) throw new Error('ข้อมูลหมวดหมู่วนซ้ำ');
    for (const r of next) { out.push(r); done.add(r.id); }
    pending = pending.filter((r) => !done.has(r.id));
  }
  return out;
}

/**
 * กู้คืนข้อมูลลงฐานข้อมูลปลายทาง (ต้อง migrate แล้ว และต้องเป็นฐานข้อมูลว่างหรือยอมให้ล้างข้อมูล)
 * ใช้กับ: (1) ทดสอบกู้คืนในฐานข้อมูลทดสอบ (2) กู้คืนจริงผ่านสคริปต์ CLI ที่ขอยืนยันก่อน
 */
export async function restoreBackup(file: string, targetUrl: string, opts: { restoreFiles?: string | null } = {}) {
  const target = new PrismaClient({ datasources: { db: { url: targetUrl } } });
  try {
    const it = readBackup(file);
    const head = (await it.next()).value as { format?: string; migrations?: string[] } | undefined;
    if (!head || head.format !== FORMAT) throw new Error('ไฟล์นี้ไม่ใช่ไฟล์สำรองของ GROCERY POS');
    const targetMig = await migrations(target);
    if (JSON.stringify(targetMig) !== JSON.stringify(head.migrations)) {
      throw new Error('เวอร์ชันฐานข้อมูลปลายทางไม่ตรงกับไฟล์สำรอง กรุณารัน migration ให้ตรงกันก่อน');
    }
    const data = new Map<string, string[]>();
    const files: { file: string; data: string }[] = [];
    let current = '';
    let counts: Record<string, number> = {};
    for await (const rec of it) {
      if (typeof rec.table === 'string') { current = rec.table; data.set(current, []); }
      else if (typeof rec.raw === 'string') data.get(current)!.push(rec.raw);
      else if (typeof rec.file === 'string') files.push(rec as { file: string; data: string });
      else if (rec.end) counts = rec.counts as Record<string, number>;
    }
    for (const [t, rows] of data) {
      if ((counts[t] ?? -1) !== rows.length) throw new Error(`ไฟล์สำรองไม่สมบูรณ์ (ตาราง ${t})`);
    }
    await target.$transaction(
      async (tx) => {
        const list = BACKUP_TABLES.map((t) => `"${t}"`).join(', ');
        await tx.$executeRawUnsafe(`TRUNCATE ${list}, "auth_sessions" RESTART IDENTITY CASCADE`);
        for (const table of BACKUP_TABLES) {
          let rows = data.get(table) ?? [];
          if (table === 'categories') {
            const parsed = rows.map((r) => ({ ...(JSON.parse(r) as { id: string; parent_id: string | null }), raw: r }));
            rows = sortCategories(parsed).map((r) => (r as unknown as { raw: string }).raw);
          }
          for (let i = 0; i < rows.length; i += 500) {
            const chunk = '[' + rows.slice(i, i + 500).join(',') + ']';
            await tx.$executeRawUnsafe(`INSERT INTO "${table}" SELECT * FROM json_populate_recordset(NULL::"${table}", $1::json)`, chunk);
          }
        }
      },
      { timeout: 30 * 60 * 1000, maxWait: 30_000 },
    );
    if (opts.restoreFiles) {
      for (const f of files) {
        const dest = path.resolve(opts.restoreFiles, f.file);
        if (!dest.startsWith(path.resolve(opts.restoreFiles))) continue; // กัน path traversal
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        await fsp.writeFile(dest, Buffer.from(f.data, 'base64'));
      }
    }
    return { counts, files: files.length };
  } finally {
    await target.$disconnect();
  }
}

/** เปรียบเทียบข้อมูลสำคัญระหว่างฐานข้อมูลจริงกับฐานข้อมูลที่กู้คืน */
export async function fingerprint(db: PrismaClient) {
  const r = await db.$queryRaw<Record<string, string>[]>`
    SELECT
      (SELECT COUNT(*) FROM sales)::text sales_count,
      (SELECT COALESCE(SUM(total),0) FROM sales WHERE status='COMPLETED')::text sales_total,
      (SELECT COALESCE(SUM(qty_on_hand),0) FROM inventory_balances)::text stock_qty,
      (SELECT COALESCE(SUM(qty_on_hand*average_cost),0) FROM inventory_balances)::text stock_value,
      (SELECT COALESCE(SUM(balance),0) FROM receivables)::text receivables,
      (SELECT COUNT(*) FROM stock_movements)::text movements,
      (SELECT COUNT(*) FROM products)::text products`;
  return r[0];
}

/** ทดสอบกู้คืนจริงลงฐานข้อมูลทดสอบ แล้วเทียบผล — ไม่แตะฐานข้อมูลจริง */
export async function verifyBackup(backupId: string, userId: string | null) {
  const b = await prisma.backupLog.findUnique({ where: { id: backupId } });
  if (!b?.filePath || b.status !== 'SUCCESS') throw new Error('ไม่พบไฟล์สำรองที่สำเร็จ');
  const url = process.env.RESTORE_TEST_DATABASE_URL;
  if (!url) throw new Error('ยังไม่ได้ตั้งค่า RESTORE_TEST_DATABASE_URL สำหรับทดสอบกู้คืน');
  const log = await prisma.backupLog.create({ data: { kind: 'RESTORE_TEST', status: 'RUNNING', filePath: b.filePath, userId } });
  try {
    if ((await sha256File(b.filePath)) !== b.checksum) throw new Error('checksum ไม่ตรง ไฟล์สำรองอาจเสียหาย');
    const res = await restoreBackup(b.filePath, url);
    const restored = new PrismaClient({ datasources: { db: { url } } });
    const fp = await fingerprint(restored);
    await restored.$disconnect();
    const msg = `กู้คืนทดสอบสำเร็จ: ${Object.values(res.counts).reduce((a, c) => a + c, 0)} แถว | ยอดขาย ${fp.sales_total} | สต็อก ${fp.stock_qty}`;
    return prisma.backupLog.update({ where: { id: log.id }, data: { status: 'SUCCESS', message: msg, finishedAt: new Date() } }).then((l) => ({ ...l, fingerprint: fp }));
  } catch (e) {
    await prisma.backupLog.update({ where: { id: log.id }, data: { status: 'FAILED', message: (e as Error).message, finishedAt: new Date() } });
    throw e;
  }
}

export async function cleanupOldBackups() {
  const s = await getSetting('backup');
  const cutoff = Date.now() - s.retentionDays * 86400e3;
  if (!fs.existsSync(config.backupDir)) return 0;
  let removed = 0;
  for (const f of await fsp.readdir(config.backupDir)) {
    if (!/^gpos-.*\.jsonl\.gz$/.test(f)) continue;
    const p = path.join(config.backupDir, f);
    if ((await fsp.stat(p)).mtimeMs < cutoff) { await fsp.rm(p); removed++; }
  }
  return removed;
}

let running = false;
/** เรียกทุกนาที: ถึงเวลาที่ตั้งไว้และวันนี้ยังไม่มี backup อัตโนมัติที่สำเร็จ → สำรองข้อมูล */
export async function backupTick(now = new Date()) {
  if (running) return;
  const s = await getSetting('backup');
  if (!s.enabled) return;
  const hhmm = new Date(now.getTime() + 7 * 3600e3).toISOString().slice(11, 16);
  if (hhmm < s.time) return;
  const today = bangkokToday(now);
  const since = new Date(`${today}T00:00:00+07:00`);
  const done = await prisma.backupLog.findFirst({ where: { kind: 'AUTO', startedAt: { gte: since }, status: { in: ['SUCCESS', 'RUNNING'] } } });
  if (done) return;
  const failedToday = await prisma.backupLog.count({ where: { kind: 'AUTO', startedAt: { gte: since }, status: 'FAILED' } });
  if (failedToday >= 3) return; // ไม่ลองซ้ำไม่รู้จบ — แสดงเตือนในหน้าระบบแทน
  running = true;
  try {
    await createBackup('AUTO', null);
    await cleanupOldBackups();
  } catch (e) {
    console.error('[backup] failed', e);
  } finally {
    running = false;
  }
}

export async function backupHealth() {
  const last = await prisma.backupLog.findFirst({ where: { kind: { in: ['AUTO', 'MANUAL'] } }, orderBy: { startedAt: 'desc' } });
  const lastOk = await prisma.backupLog.findFirst({ where: { kind: { in: ['AUTO', 'MANUAL'] }, status: 'SUCCESS' }, orderBy: { startedAt: 'desc' } });
  const stale = !lastOk || Date.now() - lastOk.startedAt.getTime() > 36 * 3600e3;
  return { last, lastSuccess: lastOk, warning: last?.status === 'FAILED' ? 'การสำรองข้อมูลครั้งล่าสุดล้มเหลว' : stale ? 'ไม่มีการสำรองข้อมูลที่สำเร็จในช่วง 36 ชั่วโมง' : null };
}
