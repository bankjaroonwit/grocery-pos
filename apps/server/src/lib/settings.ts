import { z } from 'zod';
import { prisma, Tx } from '../db';

export const settingSchemas = {
  shop: z.object({
    name: z.string().max(200).default('ร้านของชำ'),
    branch: z.string().max(100).default(''),
    address: z.string().max(500).default(''),
    phone: z.string().max(50).default(''),
    taxId: z.string().max(20).default(''),
    logoPath: z.string().max(300).nullable().default(null),
    receiptHeader: z.string().max(500).default(''),
    receiptFooter: z.string().max(500).default('ขอบคุณที่ใช้บริการ'),
    promptPayId: z.string().max(20).default(''),
  }),
  tax: z.object({
    vatRegistered: z.boolean().default(false),
    vatRate: z.number().min(0).max(30).default(7),
    pricesIncludeVat: z.boolean().default(true),
  }),
  printing: z.object({
    paperWidth: z.union([z.literal(58), z.literal(80)]).default(80),
    mode: z.enum(['BROWSER', 'NETWORK', 'AGENT']).default('BROWSER'),
    networkHost: z.string().max(100).default(''),
    networkPort: z.number().int().min(1).max(65535).default(9100),
    agentUrl: z.string().max(200).default('http://127.0.0.1:9123'),
    autoPrint: z.boolean().default(true),
    showLogo: z.boolean().default(true),
    openCashDrawer: z.boolean().default(false),
  }),
  inventory: z.object({
    expiredSalePolicy: z.enum(['BLOCK', 'WARN']).default('BLOCK'),
    nearExpiryDays: z.number().int().min(1).max(365).default(30),
    defaultCreditDays: z.number().int().min(0).max(365).default(30),
  }),
  backup: z.object({
    enabled: z.boolean().default(true),
    time: z.string().regex(/^\d{2}:\d{2}$/).default('02:00'),
    retentionDays: z.number().int().min(1).max(3650).default(30),
    extraCopyDir: z.string().max(300).default(''),
  }),
  offline: z.object({
    enabled: z.boolean().default(true),
    maxPendingSales: z.number().int().min(1).max(1000).default(200),
  }),
};

export type SettingKey = keyof typeof settingSchemas;
export type Settings = { [K in SettingKey]: z.infer<(typeof settingSchemas)[K]> };

export async function getSetting<K extends SettingKey>(key: K, db: Tx | typeof prisma = prisma): Promise<Settings[K]> {
  const row = await db.appSetting.findUnique({ where: { key } });
  return settingSchemas[key].parse(row?.value ?? {}) as Settings[K];
}

export async function getAllSettings(db: Tx | typeof prisma = prisma): Promise<Settings> {
  const rows = await db.appSetting.findMany();
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const out = {} as Record<string, unknown>;
  for (const k of Object.keys(settingSchemas) as SettingKey[]) out[k] = settingSchemas[k].parse(map.get(k) ?? {});
  return out as Settings;
}
