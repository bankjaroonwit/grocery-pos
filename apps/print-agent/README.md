# GROCERY POS — Print Agent

โปรแกรมเล็ก ๆ (Node.js ล้วน ไม่มี dependency) สำหรับเครื่องพิมพ์ใบเสร็จที่ต่อ **USB** กับคอมพิวเตอร์ POS
(เครื่องพิมพ์แบบ LAN ไม่ต้องใช้ — ตั้งโหมด "ESC/POS ผ่าน LAN" ในหน้าตั้งค่าได้เลย)

## ติดตั้งบน Windows
1. ติดตั้ง Node.js 20+ (LTS)
2. ติดตั้งไดรเวอร์เครื่องพิมพ์ → Control Panel → Devices and Printers → คลิกขวาเครื่องพิมพ์ → Printer properties → Sharing → **Share this printer** ตั้งชื่อแชร์ เช่น `POS80`
   (ถ้าพิมพ์ออกมาเป็นตัวอักษรแปลก ให้เปลี่ยนไดรเวอร์เป็น "Generic / Text Only")
3. ทดสอบเปิด agent:
```powershell
$env:PRINTER='\\localhost\POS80'; node apps/print-agent/src/agent.mjs
```
4. ตั้งค่าในหน้าเว็บ: ตั้งค่า → เครื่องพิมพ์ → วิธีพิมพ์ "Print Agent" → URL
   - Server (Docker) อยู่เครื่องเดียวกัน: `http://host.docker.internal:9123`
   - คนละเครื่อง: `http://<IP เครื่องนี้>:9123`
   แล้วกด "ทดสอบพิมพ์"
5. ให้เปิดอัตโนมัติ: Task Scheduler → Create Task → Trigger "At log on" → Action `node` อาร์กิวเมนต์ `C:\grocery-pos\apps\print-agent\src\agent.mjs` และตั้ง Environment variable `PRINTER` ระดับระบบ

## Linux
```
PRINTER=/dev/usb/lp0 node src/agent.mjs        # หรือ PRINTER=lp:POS80 (CUPS raw)
```

## ตัวแปรตั้งค่า
| ตัวแปร | ค่าเริ่มต้น | ความหมาย |
|---|---|---|
| `PRINTER` | - | `\\localhost\ชื่อแชร์`, `/dev/usb/lp0`, `COM3`, `lp:ชื่อเครื่องพิมพ์`, `tcp://IP:9100` |
| `AGENT_PORT` | 9123 | พอร์ต |
| `AGENT_HOST` | 0.0.0.0 | ใช้ `127.0.0.1` ถ้า Server อยู่เครื่องเดียวกันและไม่ใช้ Docker |
| `AGENT_TOKEN` | - | ถ้าตั้ง ต้องตั้ง `PRINT_AGENT_TOKEN` ใน `.env` ของ Server ให้ตรงกัน |
| `ALLOWED_IPS` | (วง LAN/Tailscale เท่านั้น) | จำกัด IP ที่สั่งพิมพ์ได้ |

## ทดสอบ
```powershell
node --test apps/print-agent/test/
```
