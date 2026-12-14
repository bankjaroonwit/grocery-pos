import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { ALL_PERMISSIONS, PERMISSIONS, ROLE_NAMES } from '@grocery-pos/shared';
import { prisma, withTx } from '../db';
import { config } from '../config';
import { parse, optionalText, uuid } from '../lib/validate';
import { badRequest, conflict, notFound, unauthorized } from '../lib/errors';
import { hashPassword, hashToken, newToken, passwordPolicy, verifyPassword } from '../lib/password';
import { audit } from '../lib/audit';
import { ctx, requireAuth, requirePerm, SESSION_COOKIE } from '../middleware/auth';

export const authRouter = Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.isTest ? 1000 : 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMIT', message: 'พยายามเข้าสู่ระบบบ่อยเกินไป กรุณารอ 15 นาที' } },
});

const cookieOpts = () => ({
  httpOnly: true,
  sameSite: 'strict' as const,
  secure: config.cookieSecure,
  path: '/',
  maxAge: config.sessionTtlHours * 3600 * 1000,
});

authRouter.post('/login', loginLimiter, async (req, res) => {
  const body = parse(z.object({ username: z.string().trim().min(1).max(50), password: z.string().min(1).max(200) }), req.body);
  const user = await prisma.user.findUnique({ where: { username: body.username.toLowerCase() } });
  // ตรวจรหัสผ่านเสมอแม้ไม่พบผู้ใช้ เพื่อลด timing attack
  const ok = await verifyPassword(body.password, user?.passwordHash ?? 'scrypt$16384$8$1$AAAA$AAAA');
  if (!user || !ok || !user.isActive || user.deletedAt) {
    await audit(prisma, { userId: user?.id ?? null, ip: req.ip }, 'LOGIN_FAILED', 'user', user?.id ?? null, { after: { username: body.username } });
    throw unauthorized('ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง');
  }
  const token = newToken();
  await prisma.authSession.create({
    data: {
      userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + config.sessionTtlHours * 3600 * 1000),
      ip: req.ip ?? null, userAgent: req.get('user-agent')?.slice(0, 300) ?? null,
    },
  });
  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  await audit(prisma, { userId: user.id, ip: req.ip }, 'LOGIN', 'user', user.id);
  res.cookie(SESSION_COOKIE, token, cookieOpts());
  res.json({ ok: true });
});

authRouter.post('/logout', requireAuth, async (req, res) => {
  await prisma.authSession.update({ where: { id: req.user!.sessionId }, data: { revokedAt: new Date() } });
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, async (req, res) => {
  const u = req.user!;
  res.json({ id: u.id, username: u.username, fullName: u.fullName, roleCode: u.roleCode, roleName: u.roleName, permissions: [...u.permissions] });
});

authRouter.post('/change-password', requireAuth, async (req, res) => {
  const body = parse(z.object({ currentPassword: z.string(), newPassword: z.string().max(200) }), req.body);
  if (!passwordPolicy(body.newPassword)) throw badRequest('รหัสผ่านใหม่ต้องยาวอย่างน้อย 8 ตัวอักษร');
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
  if (!(await verifyPassword(body.currentPassword, user.passwordHash))) throw badRequest('รหัสผ่านปัจจุบันไม่ถูกต้อง');
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(body.newPassword) } });
  // ออกจากระบบทุกเครื่องยกเว้นเครื่องนี้
  await prisma.authSession.updateMany({ where: { userId: user.id, id: { not: req.user!.sessionId }, revokedAt: null }, data: { revokedAt: new Date() } });
  await audit(prisma, ctx(req), 'PASSWORD_CHANGE', 'user', user.id);
  res.json({ ok: true });
});

// ───────── Users & roles (Admin) ─────────
export const usersRouter = Router();
usersRouter.use(requireAuth, requirePerm('users.manage'));

const userSelect = { id: true, username: true, fullName: true, isActive: true, lastLoginAt: true, createdAt: true, role: { select: { id: true, code: true, name: true } } };

usersRouter.get('/', async (_req, res) => {
  res.json(await prisma.user.findMany({ where: { deletedAt: null }, select: userSelect, orderBy: { createdAt: 'asc' } }));
});

const userSchema = z.object({
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,50}$/, 'ชื่อผู้ใช้ใช้ได้เฉพาะ a-z 0-9 . _ - (3-50 ตัว)'),
  fullName: z.string().trim().min(1).max(100),
  roleId: uuid(),
  password: z.string().max(200).optional(),
  isActive: z.boolean().default(true),
});

usersRouter.post('/', async (req, res) => {
  const body = parse(userSchema, req.body);
  if (!body.password || !passwordPolicy(body.password)) throw badRequest('รหัสผ่านต้องยาวอย่างน้อย 8 ตัวอักษร');
  const u = await prisma.user.create({
    data: { username: body.username, fullName: body.fullName, roleId: body.roleId, isActive: body.isActive, passwordHash: await hashPassword(body.password) },
    select: userSelect,
  });
  await audit(prisma, ctx(req), 'USER_CREATE', 'user', u.id, { after: { username: u.username, role: u.role.code } });
  res.status(201).json(u);
});

usersRouter.put('/:id', async (req, res) => {
  const body = parse(userSchema.partial({ username: true }), req.body);
  const id = parse(uuid(), req.params.id);
  const before = await prisma.user.findUnique({ where: { id }, select: userSelect });
  if (!before) throw notFound();
  if (id === req.user!.id && body.isActive === false) throw conflict('ไม่สามารถปิดใช้งานบัญชีของตัวเองได้');
  if (body.password !== undefined && body.password !== '' && !passwordPolicy(body.password)) throw badRequest('รหัสผ่านต้องยาวอย่างน้อย 8 ตัวอักษร');
  const u = await withTx(async (tx) => {
    const updated = await tx.user.update({
      where: { id },
      data: {
        fullName: body.fullName, roleId: body.roleId, isActive: body.isActive,
        ...(body.password ? { passwordHash: await hashPassword(body.password) } : {}),
      },
      select: userSelect,
    });
    // ต้องมีผู้ดูแลระบบที่ใช้งานได้อย่างน้อย 1 คนเสมอ
    const admins = await tx.user.count({ where: { isActive: true, deletedAt: null, role: { code: 'ADMIN' } } });
    if (admins === 0) throw conflict('ต้องมีผู้ดูแลระบบ (Admin) ที่ใช้งานได้อย่างน้อย 1 คน');
    if (body.password || body.isActive === false) {
      await tx.authSession.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    }
    return updated;
  });
  await audit(prisma, ctx(req), 'USER_UPDATE', 'user', id, { before, after: { ...u, passwordChanged: !!body.password } });
  res.json(u);
});

usersRouter.get('/roles', async (_req, res) => {
  const roles = await prisma.role.findMany({ include: { permissions: { include: { permission: true } } }, orderBy: { createdAt: 'asc' } });
  res.json({
    roles: roles.map((r) => ({ id: r.id, code: r.code, name: r.name, isSystem: r.isSystem, permissions: r.permissions.map((p) => p.permission.code) })),
    allPermissions: ALL_PERMISSIONS.map((code) => ({ code, description: PERMISSIONS[code] })),
    roleNames: ROLE_NAMES,
  });
});

usersRouter.put('/roles/:id', async (req, res) => {
  const id = parse(uuid(), req.params.id);
  const body = parse(z.object({ name: optionalText(100), permissions: z.array(z.enum(ALL_PERMISSIONS as [string, ...string[]])) }), req.body);
  const role = await prisma.role.findUnique({ where: { id }, include: { permissions: { include: { permission: true } } } });
  if (!role) throw notFound();
  if (role.code === 'ADMIN' && !body.permissions.includes('users.manage')) throw conflict('สิทธิ์จัดการผู้ใช้ของ Admin ถอดออกไม่ได้');
  await withTx(async (tx) => {
    const perms = await tx.permission.findMany({ where: { code: { in: body.permissions } } });
    await tx.rolePermission.deleteMany({ where: { roleId: id } });
    await tx.rolePermission.createMany({ data: perms.map((p) => ({ roleId: id, permissionId: p.id })) });
    if (body.name) await tx.role.update({ where: { id }, data: { name: body.name } });
  });
  await audit(prisma, ctx(req), 'ROLE_UPDATE', 'role', id, { before: role.permissions.map((p) => p.permission.code), after: body.permissions });
  res.json({ ok: true });
});
