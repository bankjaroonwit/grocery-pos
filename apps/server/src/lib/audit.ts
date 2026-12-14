import { Prisma } from '@prisma/client';
import { prisma, Tx } from '../db';

export interface AuditCtx {
  userId: string | null;
  ip?: string | null;
}

function toJson(v: unknown): Prisma.InputJsonValue | undefined {
  if (v === undefined || v === null) return undefined;
  return JSON.parse(JSON.stringify(v));
}

export async function audit(
  db: Tx | typeof prisma,
  ctx: AuditCtx,
  action: string,
  entityType: string,
  entityId: string | null,
  data: { before?: unknown; after?: unknown } = {},
) {
  await db.auditLog.create({
    data: {
      userId: ctx.userId,
      ip: ctx.ip ?? null,
      action,
      entityType,
      entityId,
      before: toJson(data.before),
      after: toJson(data.after),
    },
  });
}
