/** multer: ดึงไฟล์จาก FormData ที่หน้าเว็บส่งมา (memoryStorage) */
import { Buffer } from 'buffer';

interface Opts {
  limits?: { fileSize?: number };
  fileFilter?: (req: unknown, file: { mimetype: string; originalname: string }, cb: (err: unknown, ok?: boolean) => void) => void;
}
function multer(opts: Opts = {}) {
  return {
    single: (field: string) => async (req: { body: unknown; file?: unknown }, _res: unknown, next: (e?: unknown) => void) => {
      const fd = req.body;
      if (!(fd instanceof FormData)) return next();
      const fields: Record<string, string> = {};
      let file: File | null = null;
      fd.forEach((v, k) => {
        if (k === field && v instanceof File) file = v;
        else if (typeof v === 'string') fields[k] = v;
      });
      req.body = fields;
      if (!file) return next();
      const f = file as File;
      const meta = { mimetype: f.type, originalname: f.name };
      if (opts.limits?.fileSize && f.size > opts.limits.fileSize) {
        return next(Object.assign(new Error('ไฟล์ใหญ่เกินกำหนด'), { status: 400 }));
      }
      const accepted = await new Promise<{ err: unknown; ok?: boolean }>((resolve) => (opts.fileFilter ? opts.fileFilter(req, meta, (err, ok) => resolve({ err, ok })) : resolve({ err: null, ok: true })));
      if (accepted.err) return next(accepted.err);
      if (accepted.ok) req.file = { ...meta, size: f.size, fieldname: field, buffer: Buffer.from(await f.arrayBuffer()) };
      next();
    },
  };
}
multer.memoryStorage = () => ({});
export default multer;
