import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '../src/app';
import { prisma } from '../src/db';
import { seedBase } from '../prisma/seed';
import { hashPassword } from '../src/lib/password';

export const app: Express = createApp();

export async function resetDb() {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
  await seedBase(prisma);
}

/** agent ที่ login แล้ว พร้อม header ป้องกัน CSRF */
export class Client {
  agent = request.agent(app);
  get(url: string) {
    return this.agent.get(url);
  }
  post(url: string, body?: unknown) {
    return this.agent.post(url).set('X-Requested-With', 'grocery-pos').send(body as object);
  }
  put(url: string, body?: unknown) {
    return this.agent.put(url).set('X-Requested-With', 'grocery-pos').send(body as object);
  }
  delete(url: string) {
    return this.agent.delete(url).set('X-Requested-With', 'grocery-pos');
  }
}

export async function createUser(username: string, roleCode: string, password = 'password123') {
  const role = await prisma.role.findUniqueOrThrow({ where: { code: roleCode } });
  return prisma.user.create({ data: { username, fullName: username.toUpperCase(), passwordHash: await hashPassword(password), roleId: role.id } });
}

export async function login(username: string, password = 'password123') {
  const c = new Client();
  const r = await c.post('/api/auth/login', { username, password });
  if (r.status !== 200) throw new Error(`login failed ${r.status} ${JSON.stringify(r.body)}`);
  return c;
}

export async function setupAdmin() {
  await createUser('admin', 'ADMIN');
  return login('admin');
}

export async function unitId(name: string) {
  return (await prisma.unit.findUniqueOrThrow({ where: { name } })).id;
}

let skuSeq = 0;
/** สร้างสินค้าแบบง่าย: หน่วยฐาน "ชิ้น" + (ตัวเลือก) หน่วย "ลัง" */
export async function createProduct(
  c: Client,
  opts: {
    name?: string;
    retail?: string;
    wholesale?: string;
    barcode?: string;
    opening?: { qty: string; unitCost: string; expDate?: string; lotNo?: string };
    caseFactor?: string;
    casePrice?: string;
    trackExpiry?: boolean;
    reorderLevel?: string;
  } = {},
) {
  skuSeq++;
  const units: unknown[] = [
    {
      unitId: await unitId('ชิ้น'), factor: '1', isBase: true, barcodes: opts.barcode ? [opts.barcode] : [],
      prices: [{ tier: 'RETAIL', minQty: '1', price: opts.retail ?? '10.00' }, ...(opts.wholesale ? [{ tier: 'WHOLESALE', minQty: '1', price: opts.wholesale }] : [])],
    },
  ];
  if (opts.caseFactor) {
    units.push({ unitId: await unitId('ลัง'), factor: opts.caseFactor, isPurchaseDefault: true, barcodes: [], prices: [{ tier: 'RETAIL', minQty: '1', price: opts.casePrice ?? '100.00' }] });
  }
  const r = await c.post('/api/catalog/products', {
    sku: `T${String(skuSeq).padStart(5, '0')}`, name: opts.name ?? `สินค้าทดสอบ ${skuSeq}`, units, trackExpiry: opts.trackExpiry ?? false,
    reorderLevel: opts.reorderLevel ?? '0', openingStock: opts.opening ?? null,
  });
  if (r.status !== 201) throw new Error(`create product failed ${r.status} ${JSON.stringify(r.body)}`);
  const base = r.body.units.find((u: { isBase: boolean }) => u.isBase);
  const kase = r.body.units.find((u: { isBase: boolean }) => !u.isBase);
  return { id: r.body.id as string, unitId: base.id as string, caseUnitId: kase?.id as string | undefined, body: r.body };
}

export async function openSession(c: Client, float = '1000.00') {
  const r = await c.post('/api/cash/open', { openingFloat: float });
  if (r.status !== 201) throw new Error(`open session failed ${JSON.stringify(r.body)}`);
  return r.body;
}

export async function balance(productId: string) {
  const b = await prisma.inventoryBalance.findUniqueOrThrow({ where: { productId } });
  return { qty: b.qtyOnHand.toString(), avg: b.averageCost.toString() };
}

export const key = () => `k-${crypto.randomUUID()}`;

export async function sell(c: Client, lines: { productUnitId: string; qty: string }[], extra: Record<string, unknown> = {}) {
  return c.post('/api/sales', { idempotencyKey: key(), lines, cashTendered: '100000', ...extra });
}
