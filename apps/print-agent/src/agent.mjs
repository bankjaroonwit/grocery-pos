#!/usr/bin/env node
/**
 * GROCERY POS — Local Print Agent (ไม่มี dependency ภายนอก ใช้ Node.js อย่างเดียว)
 *
 * เบราว์เซอร์ส่งคำสั่ง ESC/POS ตรงไปเครื่องพิมพ์ USB ไม่ได้ จึงมีโปรแกรมนี้รันบนเครื่องที่ต่อเครื่องพิมพ์ไว้
 * Server ของร้านจะ POST ข้อมูล (raw bytes) มาที่ http://<เครื่องนี้>:9123/print แล้วโปรแกรมส่งต่อไปยัง:
 *   - Windows: เครื่องพิมพ์ที่ "แชร์" ไว้ (\\localhost\ชื่อแชร์) ด้วยคำสั่ง copy /b
 *   - Linux/macOS: device file เช่น /dev/usb/lp0 หรือคำสั่ง lp -o raw
 *   - เครื่องพิมพ์ LAN: TCP พอร์ต 9100
 *
 * ตั้งค่าด้วยตัวแปรแวดล้อม:
 *   PRINTER        = "\\\\localhost\\POS80" | "/dev/usb/lp0" | "tcp://192.168.1.50:9100" | "lp:POS80"
 *   AGENT_PORT     = 9123
 *   AGENT_HOST     = 0.0.0.0 (ต้องให้ Server ใน Docker เรียกได้) หรือ 127.0.0.1
 *   AGENT_TOKEN    = (ไม่บังคับ) ถ้าตั้งไว้ ต้องส่ง header X-Agent-Token ให้ตรง
 *   ALLOWED_IPS    = (ไม่บังคับ) รายการ IP ที่อนุญาต คั่นด้วย , (ค่าเริ่มต้น: เฉพาะวง LAN ส่วนตัว/localhost)
 */
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';

const PORT = Number(process.env.AGENT_PORT ?? 9123);
const HOST = process.env.AGENT_HOST ?? '0.0.0.0';
const PRINTER = process.env.PRINTER ?? '';
const TOKEN = process.env.AGENT_TOKEN ?? '';
const ALLOWED = (process.env.ALLOWED_IPS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const MAX_BYTES = 4 * 1024 * 1024;

export function isPrivateIp(ip) {
  const v = ip.replace(/^::ffff:/, '');
  return v === '127.0.0.1' || v === '::1' || /^10\./.test(v) || /^192\.168\./.test(v) || /^172\.(1[6-9]|2\d|3[01])\./.test(v) || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(v);
}

export function sendTcp(host, port, data) {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host, port, timeout: 5000 }, () => sock.end(data));
    sock.on('close', (err) => (err ? null : resolve()));
    sock.on('timeout', () => { sock.destroy(); reject(new Error('timeout')); });
    sock.on('error', reject);
  });
}

export async function printBytes(data, printer = PRINTER) {
  if (!printer) throw new Error('ยังไม่ได้ตั้งค่า PRINTER');
  if (printer.startsWith('tcp://')) {
    const u = new URL(printer);
    return sendTcp(u.hostname, Number(u.port || 9100), data);
  }
  if (printer.startsWith('file://')) {
    return fs.promises.appendFile(new URL(printer), data); // ใช้ทดสอบ
  }
  if (printer.startsWith('lp:')) {
    const tmp = path.join(os.tmpdir(), `gpos-${Date.now()}.bin`);
    await fs.promises.writeFile(tmp, data);
    try {
      await new Promise((res, rej) => execFile('lp', ['-d', printer.slice(3), '-o', 'raw', tmp], (e) => (e ? rej(e) : res())));
    } finally {
      fs.promises.rm(tmp, { force: true });
    }
    return;
  }
  if (process.platform === 'win32' && printer.startsWith('\\\\')) {
    // copy /b ส่ง raw bytes ไปยังเครื่องพิมพ์ที่แชร์ (ต้องตั้งไดรเวอร์เป็น Generic / Text Only หรือไดรเวอร์ที่รองรับ RAW)
    const tmp = path.join(os.tmpdir(), `gpos-${Date.now()}.bin`);
    await fs.promises.writeFile(tmp, data);
    try {
      await new Promise((res, rej) => execFile('cmd.exe', ['/d', '/c', 'copy', '/b', tmp, printer], { windowsHide: true }, (e, out, err) => (e ? rej(new Error(err || out || e.message)) : res())));
    } finally {
      fs.promises.rm(tmp, { force: true });
    }
    return;
  }
  // device file เช่น /dev/usb/lp0 หรือ COM3 (Windows serial)
  return fs.promises.writeFile(printer, data);
}

export function createServer() {
  return http.createServer((req, res) => {
    const ip = req.socket.remoteAddress ?? '';
    const deny = (code, msg) => { res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(msg); };
    if (ALLOWED.length ? !ALLOWED.includes(ip.replace(/^::ffff:/, '')) : !isPrivateIp(ip)) return deny(403, 'forbidden');
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, printer: PRINTER ? 'configured' : 'missing' }));
    }
    if (req.method !== 'POST' || req.url !== '/print') return deny(404, 'not found');
    if (TOKEN && req.headers['x-agent-token'] !== TOKEN) return deny(401, 'unauthorized');
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BYTES) { deny(413, 'too large'); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', async () => {
      if (size > MAX_BYTES) return;
      try {
        await printBytes(Buffer.concat(chunks));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
      } catch (e) {
        console.error('[print-agent] error:', e.message);
        deny(500, `พิมพ์ไม่สำเร็จ: ${e.message}`);
      }
    });
  });
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('agent.mjs')) {
  createServer().listen(PORT, HOST, () => {
    console.log(`[print-agent] พร้อมที่ http://${HOST}:${PORT} → เครื่องพิมพ์: ${PRINTER || '(ยังไม่ตั้งค่า PRINTER)'}`);
  });
}
