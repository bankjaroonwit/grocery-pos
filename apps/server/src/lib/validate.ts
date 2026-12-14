import { z, ZodTypeAny } from 'zod';
import { badRequest } from './errors';

export function parse<T extends ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    const fields = r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    throw badRequest('ข้อมูลไม่ถูกต้อง: ' + fields.map((f) => `${f.path || 'ข้อมูล'} ${f.message}`).join(', '), fields);
  }
  return r.data;
}

/** ตัวเลขทศนิยมที่ส่งมาเป็น string หรือ number → string (ไม่ผ่าน float) */
export const decimalStr = (opts: { min?: number; positive?: boolean; dp?: number } = {}) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim())
    .refine((v) => /^-?\d+(\.\d+)?$/.test(v), 'ต้องเป็นตัวเลข')
    .refine((v) => (opts.dp === undefined ? true : (v.split('.')[1]?.length ?? 0) <= opts.dp), `ทศนิยมไม่เกิน ${opts.dp} ตำแหน่ง`)
    .refine((v) => (opts.positive ? Number(v) > 0 : true), 'ต้องมากกว่า 0')
    .refine((v) => (opts.min === undefined ? true : Number(v) >= opts.min), `ต้องไม่น้อยกว่า ${opts.min}`);

export const moneyStr = (opts: { positive?: boolean } = {}) => decimalStr({ min: 0, dp: 2, ...opts });
export const qtyStr = () => decimalStr({ positive: true, dp: 4 });
export const uuid = () => z.string().uuid('รหัสอ้างอิงไม่ถูกต้อง');
export const optionalText = (max = 500) =>
  z
    .string()
    .max(max)
    .transform((s) => s.trim())
    .optional()
    .nullable()
    .transform((s) => (s ? s : null));
export const dateStr = () => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'รูปแบบวันที่ต้องเป็น YYYY-MM-DD');

export const paginationQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(50),
  q: z.string().trim().max(100).optional(),
});
