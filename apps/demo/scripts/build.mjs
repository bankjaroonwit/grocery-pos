// build เว็บเดโมทั้งชุดสำหรับ GitHub Pages → dist/site
//   DEMO_BASE=/grocery-pos/ node scripts/build.mjs
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const web = path.resolve(root, '../web');
const site = path.join(root, 'dist/site');
const base = process.env.DEMO_BASE ?? '/grocery-pos/';

if (!fs.existsSync(path.join(root, 'generated/client/wasm.js'))) execSync('node scripts/generate.mjs', { cwd: root, stdio: 'inherit' });
execSync('node scripts/build-backend.mjs', { cwd: root, stdio: 'inherit' });
execSync(`npx vite build --outDir "${site}" --emptyOutDir`, { cwd: web, stdio: 'inherit', env: { ...process.env, VITE_DEMO: '1', DEMO_BASE: base } });
fs.cpSync(path.join(root, 'dist/backend'), path.join(site, 'demo-backend'), { recursive: true });
// GitHub Pages: เปิดลิงก์ย่อยตรง ๆ ได้ (SPA) และไม่ผ่าน Jekyll
fs.copyFileSync(path.join(site, 'index.html'), path.join(site, '404.html'));
fs.writeFileSync(path.join(site, '.nojekyll'), '');
console.log(`demo site ready: ${site} (base ${base})`);
