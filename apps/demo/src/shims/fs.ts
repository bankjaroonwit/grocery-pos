/**
 * ระบบไฟล์ในหน่วยความจำ (เก็บรูปสินค้า/โลโก้ที่อัปโหลดในโหมดเดโม)
 * backend เดโมจะบันทึกลงฐานข้อมูล PGlite ผ่าน onWrite เพื่อให้อยู่ข้ามการรีโหลด
 */
import { Buffer } from 'buffer';

export const files = new Map<string, Uint8Array>();
export const hooks: { onWrite?: (path: string, data: Uint8Array) => void; onDelete?: (path: string) => void } = {};

const norm = (p: string) => p.replace(/\\/g, '/');
function write(p: string, data: string | Uint8Array) {
  const buf = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
  files.set(norm(p), buf);
  hooks.onWrite?.(norm(p), buf);
}
function read(p: string) {
  const b = files.get(norm(p));
  if (!b) throw Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' });
  return Buffer.from(b);
}
function remove(p: string) {
  files.delete(norm(p));
  hooks.onDelete?.(norm(p));
}

export const existsSync = (p: string) => files.has(norm(p)) || [...files.keys()].some((k) => k.startsWith(norm(p).replace(/\/$/, '') + '/'));
export const mkdirSync = () => undefined;
export const writeFileSync = write;
export const readFileSync = read;
export const unlinkSync = remove;
export const promises = {
  mkdir: async () => undefined,
  writeFile: async (p: string, d: string | Uint8Array) => write(p, d),
  readFile: async (p: string) => read(p),
  unlink: async (p: string) => remove(p),
  rm: async (p: string) => remove(p),
  stat: async (p: string) => ({ size: read(p).length, isFile: () => true }),
  readdir: async (dir: string) => [...files.keys()].filter((k) => k.startsWith(norm(dir) + '/')).map((k) => k.slice(norm(dir).length + 1)),
};
export default { existsSync, mkdirSync, writeFileSync, readFileSync, unlinkSync, promises };
