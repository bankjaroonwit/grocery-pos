import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from './db';
import { config } from './config';
import { errorHandler } from './middleware/error';
import { csrfGuard } from './middleware/security';
import { requireAuth } from './middleware/auth';
import { parse } from './lib/validate';
import { conflict } from './lib/errors';
import { hashPassword, passwordPolicy } from './lib/password';
import { audit } from './lib/audit';
import { authRouter, usersRouter } from './routes/auth';
import { catalogRouter } from './routes/catalog';
import { salesRouter, returnsRouter } from './routes/sales';
import { customersRouter, receivablesRouter, cashRouter, expensesRouter, promotionsRouter } from './routes/finance';
import { inventoryRouter, purchasingRouter } from './routes/inventory';
import { reportsRouter, settingsRouter, backupRouter, auditRouter, printRouter, syncRouter } from './routes/system';

export function createApp() {
  const app = express();
  app.set('trust proxy', 'loopback'); // อยู่หลัง Caddy บนเครื่องเดียวกัน/ใน docker network
  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          'img-src': ["'self'", 'data:', 'blob:'],
          'connect-src': ["'self'", 'http://127.0.0.1:9123', 'http://localhost:9123'],
          'media-src': ["'self'", 'blob:'],
          'upgrade-insecure-requests': null,
        },
      },
      crossOriginEmbedderPolicy: false,
      hsts: false, // TLS จัดการโดย Caddy
    }),
  );
  app.use(express.json({ limit: '5mb' }));
  app.use(cookieParser());

  const api = express.Router();
  api.use(rateLimit({ windowMs: 60_000, limit: config.isTest ? 100_000 : 1200, standardHeaders: true, legacyHeaders: false }));
  api.use(csrfGuard);

  /** ตรวจสถานะ server/ฐานข้อมูล (ใช้แสดงสถานะการเชื่อมต่อที่หน้าเว็บ) */
  api.get('/health', async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({ ok: true, db: true, time: new Date().toISOString(), needsSetup: (await prisma.user.count()) === 0 });
    } catch {
      res.status(503).json({ ok: false, db: false, time: new Date().toISOString() });
    }
  });

  /** ตั้งค่าครั้งแรก: สร้าง Admin คนแรกได้เฉพาะเมื่อยังไม่มีผู้ใช้ในระบบเลย */
  api.post('/setup/admin', async (req, res) => {
    const body = parse(
      z.object({ username: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,50}$/, 'ชื่อผู้ใช้ใช้ได้เฉพาะ a-z 0-9 . _ -'), fullName: z.string().trim().min(1).max(100), password: z.string().max(200) }),
      req.body,
    );
    if (!passwordPolicy(body.password)) throw conflict('รหัสผ่านต้องยาวอย่างน้อย 8 ตัวอักษร', 'WEAK_PASSWORD');
    const hash = await hashPassword(body.password);
    const user = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`LOCK TABLE users IN EXCLUSIVE MODE`;
      if ((await tx.user.count()) > 0) throw conflict('ระบบถูกตั้งค่าแล้ว', 'ALREADY_SETUP');
      const role = await tx.role.findUnique({ where: { code: 'ADMIN' } });
      if (!role) throw conflict('ยังไม่ได้รัน seed ข้อมูลพื้นฐาน (npm run seed)', 'NOT_SEEDED');
      return tx.user.create({ data: { username: body.username, fullName: body.fullName, passwordHash: hash, roleId: role.id } });
    });
    await audit(prisma, { userId: user.id, ip: req.ip }, 'SETUP_ADMIN', 'user', user.id);
    res.status(201).json({ ok: true });
  });

  api.use('/auth', authRouter);
  api.use('/users', usersRouter);
  api.use('/catalog', catalogRouter);
  api.use('/sales', salesRouter);
  api.use('/returns', returnsRouter);
  api.use('/customers', customersRouter);
  api.use('/receivables', receivablesRouter);
  api.use('/cash', cashRouter);
  api.use('/expenses', expensesRouter);
  api.use('/promotions', promotionsRouter);
  api.use('/inventory', inventoryRouter);
  api.use('/purchasing', purchasingRouter);
  api.use('/reports', reportsRouter);
  api.use('/settings', settingsRouter);
  api.use('/backups', backupRouter);
  api.use('/audit', auditRouter);
  api.use('/print', printRouter);
  api.use('/sync', syncRouter);
  api.use((_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'ไม่พบ API' } }));
  app.use('/api', api);

  // ไฟล์อัปโหลด (รูปสินค้า โลโก้ หลักฐานรายจ่าย) — ต้อง login, โลโก้ร้านเปิดให้หน้า login ได้
  app.use('/uploads/shop', express.static(path.join(config.uploadDir, 'shop'), { fallthrough: false, dotfiles: 'deny' }));
  app.use('/uploads', requireAuth, express.static(config.uploadDir, { fallthrough: false, dotfiles: 'deny' }));

  // เสิร์ฟหน้าเว็บ (PWA) ที่ build แล้ว
  if (config.webDistDir && fs.existsSync(config.webDistDir)) {
    app.use(express.static(config.webDistDir, { index: false, maxAge: '1h', setHeaders: (res, p) => { if (p.endsWith('sw.js') || p.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache'); } }));
    app.get(/^(?!\/api|\/uploads).*/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(config.webDistDir!, 'index.html'));
    });
  }
  app.use(errorHandler);
  return app;
}
