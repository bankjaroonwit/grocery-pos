// สร้าง Prisma Client รุ่น "client engine" (WASM, ไม่มี native binary) จาก schema ของ server สำหรับรันในเบราว์เซอร์
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = fs.readFileSync(path.join(root, '../server/prisma/schema.prisma'), 'utf8');
const gen = `generator client {
  provider   = "prisma-client-js"
  engineType = "client"
  output     = "../generated/client"
}`;
const out = src.replace(/generator client \{[\s\S]*?\n\}/, gen).replace(/url\s*=\s*env\("DATABASE_URL"\)/, 'url = "postgresql://demo/demo"');
fs.mkdirSync(path.join(root, 'prisma'), { recursive: true });
fs.writeFileSync(path.join(root, 'prisma/schema.prisma'), out);
execSync('npx prisma generate --schema prisma/schema.prisma', { cwd: root, stdio: 'inherit' });
