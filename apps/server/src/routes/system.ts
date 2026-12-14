import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { config } from '../config';
import { dateStr, parse, paginationQuery, uuid } from '../lib/validate';
import { badRequest, notFound } from '../lib/errors';
import { audit } from '../lib/audit';
import { addDays, bangkokRange, bangkokToday } from '../lib/dates';
import { getAllSettings, getSetting, SettingKey, settingSchemas } from '../lib/settings';
import { imageUpload, detectExt } from '../lib/upload';
import { sendTable } from '../lib/export';
import { ctx, hasPerm, requireAuth, requirePerm } from '../middleware/auth';
import * as reports from '../services/reports';
import { backupHealth, createBackup, verifyBackup } from '../services/backup';

// ═════════ Dashboard & Reports ═════════
export const reportsRouter = Router();
reportsRouter.use(requireAuth);

reportsRouter.get('/dashboard', requirePerm('dashboard.view'), async (req, res) => {
  const d = await reports.dashboard(hasPerm(req, 'reports.profit'));
  res.json({ ...d, backup: hasPerm(req, 'backup.manage') ? await backupHealth() : undefined });
});

const range = z.object({
  from: dateStr().default(() => addDays(bangkokToday(), -29)),
  to: dateStr().default(() => bangkokToday()),
  format: z.enum(['json', 'csv', 'xlsx']).default('json'),
});

const num = (key: string, header: string) => ({ key, header, numeric: true });
const txt = (key: string, header: string) => ({ key, header });

reportsRouter.get('/profit', requirePerm('reports.profit'), async (req, res) => {
  const q = parse(range.extend({ period: z.enum(['day', 'month', 'year']).default('day') }), req.query);
  const r = await reports.profitSummary(q.from, q.to, q.period);
  if (q.format === 'json') return res.json(r);
  await sendTable(res, q.format, `profit_${q.from}_${q.to}`, r.rows, [
    txt('period', 'ช่วงเวลา'), num('bills', 'จำนวนบิล'), num('grossSales', 'ยอดขายตามบิล'), num('discounts', 'ส่วนลด'), num('returns', 'รับคืน'),
    num('netSales', 'ยอดขายสุทธิ'), num('cogs', 'ต้นทุนขาย'), num('grossProfit', 'กำไรขั้นต้น'), num('expenses', 'ค่าใช้จ่าย'), num('netProfit', 'กำไรสุทธิ'),
  ]);
});

reportsRouter.get('/sales', requirePerm('reports.sales'), async (req, res) => {
  const q = parse(range.extend({ period: z.enum(['day', 'month', 'year']).default('day') }), req.query);
  const r = await reports.profitSummary(q.from, q.to, q.period);
  const canProfit = hasPerm(req, 'reports.profit');
  const rows = r.rows.map((x) => ({ period: x.period, bills: x.bills, grossSales: x.grossSales, discounts: x.discounts, returns: x.returns, netSales: x.netSales, creditSales: x.creditSales, ...(canProfit ? { grossProfit: x.grossProfit } : {}) }));
  if (q.format === 'json') return res.json({ rows, totals: canProfit ? r.totals : { ...r.totals, cogs: undefined, grossProfit: undefined, netProfit: undefined } });
  await sendTable(res, q.format, `sales_${q.from}_${q.to}`, rows, [
    txt('period', 'ช่วงเวลา'), num('bills', 'จำนวนบิล'), num('grossSales', 'ยอดขาย'), num('discounts', 'ส่วนลด'), num('returns', 'รับคืน'), num('netSales', 'ยอดขายสุทธิ'), num('creditSales', 'ขายเชื่อ'),
  ]);
});

reportsRouter.get('/sales-by-product', requirePerm('reports.sales'), async (req, res) => {
  const q = parse(range, req.query);
  const canProfit = hasPerm(req, 'reports.profit');
  const rows = ((await reports.salesByProduct(q.from, q.to)) as Record<string, unknown>[]).map((r) => (canProfit ? r : { ...r, cost: undefined, profit: undefined }));
  if (q.format === 'json') return res.json(rows);
  await sendTable(res, q.format, `sales_by_product_${q.from}_${q.to}`, rows, [
    txt('sku', 'SKU'), txt('name', 'สินค้า'), txt('category', 'หมวดหมู่'), num('qty', 'จำนวน (หน่วยฐาน)'), txt('unit', 'หน่วย'), num('revenue', 'ยอดขายสุทธิ'),
    ...(canProfit ? [num('cost', 'ต้นทุน'), num('profit', 'กำไร')] : []),
  ]);
});

reportsRouter.get('/sales-by-category', requirePerm('reports.sales'), async (req, res) => {
  const q = parse(range, req.query);
  const rows = await reports.salesByCategory(q.from, q.to);
  if (q.format === 'json') return res.json(rows);
  await sendTable(res, q.format, `sales_by_category_${q.from}_${q.to}`, rows, [txt('category', 'หมวดหมู่'), num('revenue', 'ยอดขายสุทธิ'), num('cost', 'ต้นทุน'), num('profit', 'กำไร')]);
});

reportsRouter.get('/sales-by-cashier', requirePerm('reports.sales'), async (req, res) => {
  const q = parse(range, req.query);
  const rows = (await reports.salesByCashier(q.from, q.to)) as Record<string, unknown>[];
  if (q.format === 'json') return res.json(rows);
  await sendTable(res, q.format, `sales_by_cashier_${q.from}_${q.to}`, rows, [txt('cashier', 'พนักงาน'), num('bills', 'จำนวนบิล'), num('total', 'ยอดขาย')]);
});

reportsRouter.get('/payments', requirePerm('reports.finance'), async (req, res) => {
  const q = parse(range, req.query);
  res.json(await reports.salesByPaymentMethod(q.from, q.to));
});

reportsRouter.get('/inventory', requirePerm('reports.inventory'), async (req, res) => {
  const q = parse(z.object({ format: z.enum(['json', 'csv', 'xlsx']).default('json') }), req.query);
  const canCost = hasPerm(req, 'products.view_cost');
  const rows = ((await reports.inventoryValuation()) as Record<string, unknown>[]).map((r) => (canCost ? r : { ...r, average_cost: undefined, value: undefined }));
  if (q.format === 'json') return res.json(rows);
  await sendTable(res, q.format, 'inventory', rows, [
    txt('sku', 'SKU'), txt('name', 'สินค้า'), txt('category', 'หมวดหมู่'), num('qty', 'คงเหลือ'), txt('unit', 'หน่วย'),
    ...(canCost ? [num('average_cost', 'ต้นทุนเฉลี่ย'), num('value', 'มูลค่า')] : []), num('reorder_level', 'จุดสั่งซื้อ'),
  ]);
});

reportsRouter.get('/low-stock', requirePerm('reports.inventory', 'inventory.view'), async (_req, res) => {
  res.json(await reports.lowStock());
});

reportsRouter.get('/expiry', requirePerm('reports.inventory', 'inventory.view'), async (req, res) => {
  const q = parse(z.object({ mode: z.enum(['near', 'expired', 'all']).default('near'), days: z.coerce.number().int().optional(), format: z.enum(['json', 'csv', 'xlsx']).default('json') }), req.query);
  const rows = (await reports.expiryReport(q.mode, q.days)) as Record<string, unknown>[];
  if (q.format === 'json') return res.json(rows);
  await sendTable(res, q.format, `expiry_${q.mode}`, rows, [txt('sku', 'SKU'), txt('name', 'สินค้า'), txt('lot_no', 'ล็อต'), txt('exp_date', 'วันหมดอายุ'), num('days_left', 'เหลือ (วัน)'), num('qty', 'จำนวน'), txt('unit', 'หน่วย')]);
});

reportsRouter.get('/movers', requirePerm('reports.inventory'), async (req, res) => {
  const q = parse(range.extend({ kind: z.enum(['fast', 'slow']).default('fast'), limit: z.coerce.number().int().min(1).max(500).default(50) }), req.query);
  const rows = (await reports.movers(q.from, q.to, q.kind, q.limit)) as Record<string, unknown>[];
  if (q.format === 'json') return res.json(rows);
  await sendTable(res, q.format, `${q.kind}_movers`, rows, [txt('sku', 'SKU'), txt('name', 'สินค้า'), num('qty_sold', 'ขายได้'), num('on_hand', 'คงเหลือ'), txt('unit', 'หน่วย')]);
});

reportsRouter.get('/receivables', requirePerm('reports.finance', 'receivables.view'), async (req, res) => {
  const q = parse(z.object({ overdue: z.enum(['true', 'false']).default('false'), format: z.enum(['json', 'csv', 'xlsx']).default('json') }), req.query);
  const rows = (await reports.receivablesReport(q.overdue === 'true')) as Record<string, unknown>[];
  if (q.format === 'json') return res.json(rows);
  await sendTable(res, q.format, q.overdue === 'true' ? 'receivables_overdue' : 'receivables', rows, [
    txt('customer', 'ลูกค้า'), txt('phone', 'โทร'), txt('sale_no', 'เลขที่บิล'), txt('due_date', 'ครบกำหนด'), num('original_amount', 'ยอดเดิม'), num('balance', 'คงค้าง'), num('days_overdue', 'เกินกำหนด (วัน)'),
  ]);
});

reportsRouter.get('/expenses', requirePerm('reports.finance', 'expenses.view'), async (req, res) => {
  const q = parse(range, req.query);
  const r = await reports.expensesReport(q.from, q.to);
  if (q.format === 'json') return res.json(r);
  await sendTable(res, q.format, `expenses_${q.from}_${q.to}`, r.detail.map((e) => ({ date: e.paidDate.toISOString().slice(0, 10), no: e.expenseNo, category: e.category.name, description: e.description, method: e.method, amount: e.amount.toString() })), [
    txt('date', 'วันที่'), txt('no', 'เลขที่'), txt('category', 'หมวด'), txt('description', 'รายละเอียด'), txt('method', 'วิธีจ่าย'), num('amount', 'จำนวนเงิน'),
  ]);
});

reportsRouter.get('/payables', requirePerm('reports.finance', 'suppliers.pay'), async (req, res) => {
  const q = parse(z.object({ format: z.enum(['json', 'csv', 'xlsx']).default('json') }), req.query);
  const rows = (await reports.payablesReport()) as Record<string, unknown>[];
  if (q.format === 'json') return res.json(rows);
  await sendTable(res, q.format, 'payables', rows, [txt('supplier', 'ผู้จำหน่าย'), txt('invoice_no', 'เลขใบแจ้งหนี้'), txt('gr_no', 'ใบรับสินค้า'), txt('due_date', 'ครบกำหนด'), num('total', 'ยอดรวม'), num('paid', 'จ่ายแล้ว'), num('balance', 'คงค้าง')]);
});

reportsRouter.get('/cash-sessions', requirePerm('reports.finance', 'cash.view_all'), async (req, res) => {
  const q = parse(range, req.query);
  const { start, end } = bangkokRange(q.from, q.to);
  const rows = await prisma.cashSession.findMany({ where: { openedAt: { gte: start, lt: end } }, orderBy: { openedAt: 'desc' } });
  const data = rows.map((s) => ({ sessionNo: s.sessionNo, status: s.status, openedAt: s.openedAt, closedAt: s.closedAt, openingFloat: s.openingFloat, expectedCash: s.expectedCash, countedCash: s.countedCash, difference: s.difference }));
  if (q.format === 'json') return res.json(data);
  await sendTable(res, q.format, `cash_sessions_${q.from}_${q.to}`, data, [
    txt('sessionNo', 'เลขที่กะ'), txt('status', 'สถานะ'), txt('openedAt', 'เปิด'), txt('closedAt', 'ปิด'), num('openingFloat', 'เงินตั้งต้น'), num('expectedCash', 'เงินที่ควรมี'), num('countedCash', 'นับได้'), num('difference', 'ส่วนต่าง'),
  ]);
});

// ═════════ Settings ═════════
export const settingsRouter = Router();

/** ข้อมูลร้านสาธารณะ (ชื่อ/โลโก้) สำหรับหน้า Login — ไม่มีข้อมูลลับ */
settingsRouter.get('/public', async (_req, res) => {
  const shop = await getSetting('shop');
  res.json({ name: shop.name, logoPath: shop.logoPath });
});

settingsRouter.get('/', requireAuth, async (_req, res) => {
  res.json(await getAllSettings());
});

settingsRouter.put('/:key', requireAuth, requirePerm('settings.manage'), async (req, res) => {
  const key = req.params.key as SettingKey;
  if (!(key in settingSchemas)) throw notFound('ไม่พบหมวดการตั้งค่า');
  const value = parse(settingSchemas[key], req.body);
  const before = await prisma.appSetting.findUnique({ where: { key } });
  await prisma.appSetting.upsert({ where: { key }, create: { key, value, updatedById: req.user!.id }, update: { value, updatedById: req.user!.id } });
  await audit(prisma, ctx(req), 'SETTINGS_UPDATE', 'app_settings', key, { before: before?.value, after: value });
  res.json(value);
});

settingsRouter.post('/logo', requireAuth, requirePerm('settings.manage'), imageUpload.single('logo'), async (req, res) => {
  if (!req.file) throw badRequest('กรุณาเลือกรูปภาพ');
  const ext = detectExt(req.file.buffer);
  if (!ext || ext === 'pdf') throw badRequest('ไฟล์รูปภาพไม่ถูกต้อง');
  const dir = path.join(config.uploadDir, 'shop');
  fs.mkdirSync(dir, { recursive: true });
  const name = `logo-${Date.now()}.${ext}`;
  fs.writeFileSync(path.join(dir, name), req.file.buffer);
  const shop = await getSetting('shop');
  const value = { ...shop, logoPath: `shop/${name}` };
  await prisma.appSetting.upsert({ where: { key: 'shop' }, create: { key: 'shop', value }, update: { value } });
  await audit(prisma, ctx(req), 'SETTINGS_LOGO', 'app_settings', 'shop', { after: { logoPath: value.logoPath } });
  res.json(value);
});

// ═════════ Backup ═════════
export const backupRouter = Router();
backupRouter.use(requireAuth, requirePerm('backup.manage'));

backupRouter.get('/', async (_req, res) => {
  const [logs, health] = await Promise.all([prisma.backupLog.findMany({ orderBy: { startedAt: 'desc' }, take: 100 }), backupHealth()]);
  res.json({ logs, health, backupDir: config.backupDir, restoreTestConfigured: !!process.env.RESTORE_TEST_DATABASE_URL });
});
backupRouter.post('/', async (req, res) => {
  const log = await createBackup('MANUAL', req.user!.id);
  await audit(prisma, ctx(req), 'BACKUP_CREATE', 'backup_log', log.id);
  res.status(201).json(log);
});
backupRouter.post('/:id/verify', async (req, res) => {
  const r = await verifyBackup(parse(uuid(), req.params.id), req.user!.id);
  await audit(prisma, ctx(req), 'BACKUP_VERIFY', 'backup_log', r.id, { after: { status: r.status, message: r.message } });
  res.json(r);
});
backupRouter.get('/:id/download', async (req, res) => {
  const b = await prisma.backupLog.findUnique({ where: { id: parse(uuid(), req.params.id) } });
  if (!b?.filePath || b.status !== 'SUCCESS' || !fs.existsSync(b.filePath)) throw notFound('ไม่พบไฟล์สำรอง');
  await audit(prisma, ctx(req), 'BACKUP_DOWNLOAD', 'backup_log', b.id);
  res.download(b.filePath, path.basename(b.filePath));
});

// ═════════ Audit log ═════════
export const auditRouter = Router();
auditRouter.use(requireAuth, requirePerm('audit.view'));
auditRouter.get('/', async (req, res) => {
  const q = parse(paginationQuery.extend({ entityType: z.string().max(50).optional(), userId: uuid().optional(), action: z.string().max(50).optional(), from: dateStr().optional(), to: dateStr().optional() }), req.query);
  const where: Prisma.AuditLogWhereInput = {
    ...(q.entityType ? { entityType: q.entityType } : {}),
    ...(q.userId ? { userId: q.userId } : {}),
    ...(q.action ? { action: { contains: q.action } } : {}),
  };
  if (q.from || q.to) {
    const { start, end } = bangkokRange(q.from ?? '2000-01-01', q.to ?? '2999-12-31');
    where.createdAt = { gte: start, lt: end };
  }
  const [total, items] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
  ]);
  const users = await prisma.user.findMany({ select: { id: true, fullName: true } });
  res.json({ total, items: items.map((a) => ({ ...a, userName: users.find((u) => u.id === a.userId)?.fullName ?? '' })) });
});

// ═════════ Print service ═════════
export const printRouter = Router();
printRouter.use(requireAuth);

/**
 * ส่งข้อมูล ESC/POS (ที่หน้าเว็บสร้างเป็นภาพ raster แล้ว รองรับภาษาไทยทุกรุ่น) ไปยังเครื่องพิมพ์
 * - NETWORK: server ส่งตรงไปที่ IP:9100 ของเครื่องพิมพ์ใน LAN
 * - AGENT: ส่งต่อให้ Print Agent ที่ติดตั้งบนเครื่อง POS (เครื่องพิมพ์ USB)
 */
printRouter.post('/raw', requirePerm('pos.sell', 'sales.reprint', 'receivables.collect', 'settings.manage'), async (req, res) => {
  const { data } = parse(z.object({ data: z.string().max(4_000_000) }), req.body);
  const bytes = Buffer.from(data, 'base64');
  const p = await getSetting('printing');
  if (p.mode === 'NETWORK') {
    if (!p.networkHost) throw badRequest('ยังไม่ได้ตั้งค่า IP เครื่องพิมพ์');
    await new Promise<void>((resolve, reject) => {
      const sock = net.createConnection({ host: p.networkHost, port: p.networkPort, timeout: 5000 }, () => sock.end(bytes));
      sock.on('close', (hadErr) => (hadErr ? undefined : resolve()));
      sock.on('timeout', () => { sock.destroy(); reject(badRequest('เชื่อมต่อเครื่องพิมพ์ไม่ได้ (หมดเวลา)')); });
      sock.on('error', (e) => reject(badRequest(`เชื่อมต่อเครื่องพิมพ์ไม่ได้: ${e.message}`)));
    });
  } else if (p.mode === 'AGENT') {
    const r = await fetch(`${p.agentUrl.replace(/\/$/, '')}/print`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', ...(process.env.PRINT_AGENT_TOKEN ? { 'X-Agent-Token': process.env.PRINT_AGENT_TOKEN } : {}) }, body: bytes, signal: AbortSignal.timeout(10000) }).catch((e) => {
      throw badRequest(`ติดต่อ Print Agent ไม่ได้: ${(e as Error).message}`);
    });
    if (!r.ok) throw badRequest(`Print Agent ตอบกลับผิดพลาด: ${await r.text()}`);
  } else {
    throw badRequest('โหมดการพิมพ์ปัจจุบันเป็น BROWSER (พิมพ์ผ่านหน้าต่างพิมพ์ของเบราว์เซอร์)');
  }
  res.json({ ok: true });
});

// ═════════ Sync history (offline queue) ═════════
export const syncRouter = Router();
syncRouter.use(requireAuth);
syncRouter.get('/history', requirePerm('pos.sell'), async (req, res) => {
  const q = parse(paginationQuery, req.query);
  const where = hasPerm(req, 'reports.sales') ? {} : { userId: req.user!.id };
  res.json(await prisma.syncQueue.findMany({ where, orderBy: { receivedAt: 'desc' }, take: q.pageSize }));
});
