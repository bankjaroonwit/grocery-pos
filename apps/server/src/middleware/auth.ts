import type { NextFunction, Request, Response } from 'express';
import { PermissionCode } from '@grocery-pos/shared';
import { prisma } from '../db';
import { config } from '../config';
import { forbidden, unauthorized } from '../lib/errors';
import { hashToken } from '../lib/password';
import { AuditCtx } from '../lib/audit';

export const SESSION_COOKIE = 'gpos_session';

export interface AuthUser {
  id: string;
  username: string;
  fullName: string;
  roleCode: string;
  roleName: string;
  permissions: Set<PermissionCode>;
  sessionId: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export async function loadUserFromToken(token: string | undefined): Promise<AuthUser | null> {
  if (!token) return null;
  const session = await prisma.authSession.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: { include: { role: { include: { permissions: { include: { permission: true } } } } } } },
  });
  if (!session || session.revokedAt || session.expiresAt < new Date()) return null;
  const u = session.user;
  if (!u.isActive || u.deletedAt) return null;
  // ต่ออายุ session แบบ sliding (อัปเดตไม่เกินทุก 5 นาที)
  if (Date.now() - session.lastSeenAt.getTime() > 5 * 60 * 1000) {
    await prisma.authSession.update({
      where: { id: session.id },
      data: { lastSeenAt: new Date(), expiresAt: new Date(Date.now() + config.sessionTtlHours * 3600 * 1000) },
    });
  }
  return {
    id: u.id,
    username: u.username,
    fullName: u.fullName,
    roleCode: u.role.code,
    roleName: u.role.name,
    permissions: new Set(u.role.permissions.map((rp) => rp.permission.code as PermissionCode)),
    sessionId: session.id,
  };
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const user = await loadUserFromToken(req.cookies?.[SESSION_COOKIE]);
  if (!user) throw unauthorized();
  req.user = user;
  next();
}

export function requirePerm(...perms: PermissionCode[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) throw unauthorized();
    if (!perms.some((p) => req.user!.permissions.has(p))) throw forbidden();
    next();
  };
}

export function hasPerm(req: Request, perm: PermissionCode): boolean {
  return !!req.user?.permissions.has(perm);
}

export function ctx(req: Request): AuditCtx {
  return { userId: req.user?.id ?? null, ip: req.ip ?? null };
}
