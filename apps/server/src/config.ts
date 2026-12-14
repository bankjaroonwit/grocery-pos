import path from 'node:path';

function required(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (!v) throw new Error(`Missing environment variable ${name}`);
  return v;
}

const nodeEnv = process.env.NODE_ENV ?? 'development';

export const config = {
  nodeEnv,
  isProd: nodeEnv === 'production',
  isTest: nodeEnv === 'test',
  port: Number(process.env.PORT ?? 3000),
  host: process.env.HOST ?? '0.0.0.0',
  databaseUrl: required('DATABASE_URL'),
  sessionSecret: required('SESSION_SECRET', nodeEnv === 'production' ? undefined : 'dev-only-secret'),
  sessionTtlHours: Number(process.env.SESSION_TTL_HOURS ?? 12),
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  uploadDir: path.resolve(process.env.UPLOAD_DIR ?? './uploads'),
  backupDir: path.resolve(process.env.BACKUP_DIR ?? './backups'),
  webDistDir: process.env.WEB_DIST_DIR ? path.resolve(process.env.WEB_DIST_DIR) : null,
  allowedOrigins: (process.env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
};

if (config.isProd && config.sessionSecret.length < 24) {
  throw new Error('SESSION_SECRET ต้องยาวอย่างน้อย 24 ตัวอักษรใน production');
}
