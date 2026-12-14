import type { NextFunction, Request, Response } from 'express';
import { config } from '../config';
import { AppError } from '../lib/errors';

/**
 * CSRF: ใช้ cookie SameSite=Strict + บังคับ header X-Requested-With สำหรับคำขอที่เปลี่ยนข้อมูล
 * (เบราว์เซอร์ส่ง custom header ข้ามโดเมนไม่ได้หากไม่ผ่าน CORS ซึ่งระบบไม่เปิด)
 * และตรวจ Origin ให้ตรงกับ Host เมื่อมี header Origin
 */
export function csrfGuard(req: Request, _res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('x-requested-with') !== 'grocery-pos') {
    throw new AppError(403, 'CSRF', 'คำขอไม่ผ่านการตรวจสอบความปลอดภัย (CSRF)');
  }
  const origin = req.get('origin');
  if (origin) {
    let ok = false;
    try {
      const o = new URL(origin);
      ok = o.host === req.get('host') || config.allowedOrigins.includes(origin);
    } catch {
      ok = false;
    }
    if (!ok) throw new AppError(403, 'CSRF', 'Origin ไม่ได้รับอนุญาต');
  }
  next();
}
