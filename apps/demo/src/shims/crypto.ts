/** node:crypto เท่าที่ server ใช้ (sha256, scrypt, randomBytes, randomUUID) */
import { Buffer } from 'buffer';
import { sha256 } from '@noble/hashes/sha2';
import { scryptAsync } from '@noble/hashes/scrypt';

export function randomBytes(n: number) {
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  return Buffer.from(a);
}
export function randomUUID(): string {
  return globalThis.crypto.randomUUID();
}
export function createHash(alg: string) {
  if (alg !== 'sha256') throw new Error(`hash ${alg} ไม่รองรับในโหมดเดโม`);
  const h = sha256.create();
  const api = {
    update(data: string | Uint8Array) {
      h.update(typeof data === 'string' ? new TextEncoder().encode(data) : data);
      return api;
    },
    digest(enc?: 'hex' | 'base64') {
      const out = Buffer.from(h.digest());
      return enc ? out.toString(enc) : out;
    },
  };
  return api;
}
export function scrypt(pw: string, salt: Uint8Array, len: number, opts: { N: number; r: number; p: number }, cb: (e: unknown, v?: Buffer) => void) {
  scryptAsync(new TextEncoder().encode(pw), salt, { N: opts.N, r: opts.r, p: opts.p, dkLen: len }).then(
    (v) => cb(null, Buffer.from(v)),
    (e) => cb(e),
  );
}
export function timingSafeEqual(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}
export default { randomBytes, randomUUID, createHash, scrypt, timingSafeEqual };
