import type { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { PricingError } from '@grocery-pos/shared';
import { AppError } from '../lib/errors';

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof AppError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
  }
  if (err instanceof PricingError) {
    return res.status(400).json({ error: { code: err.code, message: err.message } });
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      return res.status(409).json({ error: { code: 'DUPLICATE', message: 'ข้อมูลซ้ำกับที่มีอยู่แล้ว', details: err.meta } });
    }
    if (err.code === 'P2025') {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'ไม่พบข้อมูล' } });
    }
    if (err.code === 'P2003') {
      return res.status(409).json({ error: { code: 'REFERENCED', message: 'ข้อมูลถูกอ้างอิงอยู่ ไม่สามารถดำเนินการได้' } });
    }
    if (err.code === 'P2034') {
      return res.status(409).json({ error: { code: 'RETRY', message: 'มีการทำรายการพร้อมกัน กรุณาลองใหม่' } });
    }
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (/check constraint|violates check/i.test(msg)) {
    return res.status(409).json({ error: { code: 'CONSTRAINT', message: 'ข้อมูลขัดกับกฎของระบบ (เช่น สต็อกติดลบ)' } });
  }
  if ((err as { type?: string })?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'BAD_JSON', message: 'รูปแบบข้อมูลไม่ถูกต้อง' } });
  }
  console.error(`[error] ${req.method} ${req.originalUrl}`, err);
  res.status(500).json({ error: { code: 'INTERNAL', message: 'เกิดข้อผิดพลาดภายในระบบ' } });
}
