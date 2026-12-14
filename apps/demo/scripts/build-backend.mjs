// bundle โค้ด server ตัวจริงให้รันในเบราว์เซอร์ → dist/backend/ (backend.js + ไฟล์ WASM)
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repo = path.resolve(root, '../..');
const out = path.join(root, 'dist/backend');
const shim = (f) => path.join(root, 'src/shims', f);

const aliases = {
  express: shim('express.ts'),
  helmet: shim('noop.ts'),
  'cookie-parser': shim('noop.ts'),
  'express-rate-limit': shim('noop.ts'),
  multer: shim('multer.ts'),
  exceljs: path.join(repo, 'node_modules/exceljs/dist/exceljs.min.js'),
  'node:crypto': shim('crypto.ts'),
  crypto: shim('crypto.ts'),
  'node:util': shim('util.ts'),
  'node:fs': shim('fs.ts'),
  fs: shim('fs.ts'),
  'node:fs/promises': shim('fs-promises.ts'),
  'node:path': shim('path.ts'),
  path: shim('path.ts'),
  'node:net': shim('unsupported.ts'),
  'node:zlib': shim('unsupported.ts'),
  'node:readline': shim('unsupported.ts'),
  '#wasm-compiler-loader': shim('wasm-loader.ts'),
  '@grocery-pos/shared': path.join(repo, 'packages/shared/src/index.ts'),
};

fs.rmSync(out, { recursive: true, force: true });
await build({
  entryPoints: [path.join(root, 'src/backend.ts')],
  outfile: path.join(out, 'backend.js'),
  bundle: true,
  platform: 'browser',
  format: 'esm',
  target: 'es2022',
  minify: true,
  sourcemap: false,
  legalComments: 'none',
  inject: [shim('globals.ts')],
  loader: { '.sql': 'text' },
  define: { 'process.env.NODE_ENV': '"demo"', 'process.env.PRISMA_LOG': '""' },
  logLevel: 'warning',
  plugins: [
    {
      name: 'demo-aliases',
      setup(b) {
        b.onResolve({ filter: /.*/ }, (args) => {
          if (aliases[args.path]) return { path: aliases[args.path] };
          if (args.path === '@prisma/client' && !args.importer.endsWith(path.join('shims', 'prisma.ts'))) return { path: shim('prisma.ts') };
          if (/[\\/]services[\\/]backup$/.test(args.path) || args.path === './services/backup' || args.path === '../services/backup') return { path: shim('backup.ts') };
          return undefined;
        });
      },
    },
  ],
});

// ไฟล์ WASM/ข้อมูลที่ต้องโหลดตอนรัน
const pgDist = path.join(repo, 'node_modules/@electric-sql/pglite/dist');
for (const f of ['pglite.wasm', 'pglite.data', 'pg_trgm.tar.gz']) fs.copyFileSync(path.join(pgDist, f), path.join(out, f));
fs.copyFileSync(path.join(root, 'generated/client/query_compiler_bg.wasm'), path.join(out, 'query_compiler_bg.wasm'));
for (const f of fs.readdirSync(out)) console.log(`${f}\t${(fs.statSync(path.join(out, f)).size / 1024 / 1024).toFixed(2)} MB`);
