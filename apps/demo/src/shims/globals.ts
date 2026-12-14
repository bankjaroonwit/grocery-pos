/** ตัวแปร global ที่โค้ดฝั่ง Node คาดหวัง */
import { Buffer } from 'buffer';
// polyfill ของ buffer ไม่รองรับ base64url (ใช้สร้าง session token)
const origToString = Buffer.prototype.toString;
Buffer.prototype.toString = function (this: Buffer, enc?: string, ...rest: unknown[]) {
  if (enc === 'base64url') return origToString.call(this, 'base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return (origToString as (...a: unknown[]) => string).call(this, enc, ...rest);
} as typeof Buffer.prototype.toString;
const g = globalThis as unknown as Record<string, unknown>;
g.Buffer ??= Buffer;
g.global ??= globalThis;
g.process ??= {
  env: { NODE_ENV: 'demo', DATABASE_URL: 'postgresql://demo/demo', SESSION_SECRET: 'demo-only-secret-in-browser', UPLOAD_DIR: '/uploads', BACKUP_DIR: '/backups' },
  argv: [],
  platform: 'browser',
  version: 'v22.0.0',
  versions: {},
  cwd: () => '/',
  nextTick: (fn: (...a: unknown[]) => void, ...a: unknown[]) => queueMicrotask(() => fn(...a)),
  exit: () => undefined,
  on: () => undefined,
  emitWarning: () => undefined,
};
// GitHub Pages ส่ง header COOP/COEP ไม่ได้ → ไม่มี SharedArrayBuffer; Prisma ใช้แค่ตรวจ instanceof
if (typeof (globalThis as Record<string, unknown>).SharedArrayBuffer === 'undefined') {
  g.SharedArrayBuffer = class SharedArrayBufferUnavailable {
    static [Symbol.hasInstance]() {
      return false;
    }
  };
}
export { Buffer };
