/** @prisma/client สำหรับเบราว์เซอร์: ใช้ query compiler แบบ WASM + driver adapter ของ PGlite */
import { PrismaPGlite } from 'pglite-prisma-adapter';
import * as generated from '../../generated/client/wasm.js';
import { pg } from '../pg';

export * from '../../generated/client/wasm.js';
const Base = (generated as unknown as { PrismaClient: new (o: object) => object }).PrismaClient;

export class PrismaClient extends Base {
  constructor(opts: Record<string, unknown> = {}) {
    super({ ...opts, log: ['warn', 'error'], adapter: opts.adapter ?? new PrismaPGlite(pg) });
  }
}
