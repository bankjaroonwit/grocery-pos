import multer from 'multer';
import { badRequest } from './errors';

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

export const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => (IMAGE_TYPES.includes(file.mimetype) ? cb(null, true) : cb(badRequest('รองรับเฉพาะไฟล์ JPG, PNG, WEBP'))),
});

export const attachmentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) =>
    [...IMAGE_TYPES, 'application/pdf'].includes(file.mimetype) ? cb(null, true) : cb(badRequest('รองรับเฉพาะรูปภาพหรือ PDF')),
});

export const tableUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => (/\.(csv|xlsx)$/i.test(file.originalname) ? cb(null, true) : cb(badRequest('รองรับเฉพาะไฟล์ .csv หรือ .xlsx'))),
});

/** ตรวจ magic bytes เพื่อกันไฟล์ปลอมนามสกุล */
export function detectExt(buf: Buffer): string | null {
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'jpg';
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'webp';
  if (buf.slice(0, 5).toString() === '%PDF-') return 'pdf';
  return null;
}
