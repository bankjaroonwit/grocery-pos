// เสิร์ฟ dist/site ที่ http://localhost:4173/grocery-pos/ แบบเดียวกับ GitHub Pages (ไว้ทดสอบในเครื่อง)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const site = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist/site');
const base = process.env.DEMO_BASE ?? '/grocery-pos/';
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.json': 'application/json', '.gz': 'application/gzip', '.data': 'application/octet-stream' };
http
  .createServer((req, res) => {
    const url = decodeURIComponent((req.url ?? '/').split('?')[0]);
    if (!url.startsWith(base)) return res.writeHead(302, { Location: base }).end();
    let file = path.join(site, url.slice(base.length));
    if (!file.startsWith(site)) return res.writeHead(403).end();
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    let status = 200;
    if (!fs.existsSync(file)) [file, status] = [path.join(site, '404.html'), 404];
    res.writeHead(status, { 'Content-Type': types[path.extname(file)] ?? 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  })
  .listen(Number(process.env.PORT ?? 4173), () => console.log(`http://localhost:${process.env.PORT ?? 4173}${base}`));
