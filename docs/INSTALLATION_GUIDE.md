# คู่มือติดตั้ง (Installation Guide)

> **ค่าใช้จ่าย**: ซอฟต์แวร์ทั้งหมดฟรี (Docker, PostgreSQL, Caddy, Tailscale แผน Personal) — ไม่มีบริการที่เก็บเงินรายเดือน
> สิ่งที่อาจต้องซื้อเอง: เครื่อง Server/คอมพิวเตอร์, เครื่องพิมพ์ใบเสร็จ, เครื่องสแกน USB, UPS, External HDD

## 1. สิ่งที่ต้องเตรียม
| อุปกรณ์ | ข้อแนะนำ |
|---|---|
| เครื่อง Server | ใช้เครื่อง POS เป็น Server ได้ (Windows 10/11 Pro หรือ Linux), RAM ≥ 8 GB, SSD |
| เครือข่าย | Router ในร้าน, ตั้ง **IP คงที่** ให้เครื่อง Server (DHCP reservation) |
| UPS | สำหรับ Server + Router (กันไฟดับระหว่างเขียนข้อมูล) |
| เครื่องพิมพ์ | Thermal 58/80 มม. รองรับ ESC/POS (USB หรือ LAN) |
| สำรองข้อมูล | External HDD/NAS อีก 1 ชิ้น |

## 2. ติดตั้งด้วย Docker (แนะนำสำหรับใช้งานจริง)

### 2.1 ติดตั้ง Docker
- Windows: ติดตั้ง Docker Desktop (ใช้ฟรีสำหรับธุรกิจขนาดเล็ก ตามเงื่อนไขของ Docker — ตรวจเงื่อนไขล่าสุดก่อนใช้) และเปิด "Start Docker Desktop when you sign in"
- Linux (Ubuntu): `curl -fsSL https://get.docker.com | sh`

### 2.2 ตั้งค่า
```powershell
cd grocery-pos
copy .env.example .env
notepad .env
```
แก้ค่าใน `.env`:
- `POSTGRES_PASSWORD` — รหัสผ่านฐานข้อมูล (ยาว เดายาก)
- `SESSION_SECRET` — ค่าสุ่มยาว ≥ 32 ตัวอักษร
- `SITE_ADDRESSES` — ที่อยู่ที่ใช้เข้าระบบ เช่น `https://localhost, https://192.168.1.10` (+ ชื่อ Tailscale ถ้าใช้)
- `EXTRA_BACKUP_DIR` — path ของ External HDD (ถ้ามี)

### 2.3 เริ่มระบบ
```powershell
docker compose up -d --build
```
```powershell
docker compose ps
```
ตอนเริ่ม container `app` จะรัน migration และข้อมูลพื้นฐาน (บทบาท/สิทธิ์/หน่วยนับ/หมวดค่าใช้จ่าย) อัตโนมัติ — **ไม่มีข้อมูลตัวอย่าง**

### 2.4 สร้างบัญชี Admin
เปิด `https://localhost` บนเครื่อง Server → ระบบจะแสดงหน้า "ตั้งค่าครั้งแรก" ให้สร้างบัญชี Admin (ทำได้ครั้งเดียวเมื่อยังไม่มีผู้ใช้)
หรือใช้คำสั่ง (กรณีลืมรหัสผ่าน Admin ก็ใช้คำสั่งนี้รีเซ็ตได้):
```powershell
docker compose exec app node dist/scripts/create-admin.js
```

### 2.5 ตั้งค่าเริ่มต้นในหน้าเว็บ
1. ตั้งค่า → ข้อมูลร้าน (ชื่อ ที่อยู่ เบอร์โทร PromptPay ID โลโก้)
2. ตั้งค่า → เครื่องพิมพ์ → กด "ทดสอบพิมพ์"
3. ผู้ใช้และสิทธิ์ → เพิ่มพนักงาน
4. สินค้า → เพิ่ม/นำเข้าจาก Excel พร้อม "ยอดยกมา"
5. กะเงินสด → เปิดกะ → เริ่มขาย

## 3. เชื่อมต่อมือถือ (สแกนด้วยกล้อง)
เบราว์เซอร์อนุญาตกล้องเฉพาะ **HTTPS** จึงต้องให้มือถือเชื่อถือใบรับรองของร้าน (ครั้งเดียวต่อเครื่อง):
1. มือถือต่อ Wi-Fi ร้าน
2. เปิด `http://<IP เครื่อง Server>/ca.crt` → ติดตั้งใบรับรอง
   - Android: ตั้งค่า → ความปลอดภัย → การเข้ารหัสและข้อมูลรับรอง → ติดตั้งใบรับรอง → ใบรับรอง CA
   - iPhone: ตั้งค่า → โปรไฟล์ที่ดาวน์โหลด → ติดตั้ง แล้วไปที่ ทั่วไป → เกี่ยวกับ → การตั้งค่าความเชื่อถือใบรับรอง → เปิด
3. เปิด `https://<IP เครื่อง Server>` → login → เมนู "สแกน (มือถือ)"
4. (ไม่บังคับ) "เพิ่มไปยังหน้าจอหลัก" เพื่อใช้เหมือนแอป (PWA)

ทางเลือก: ใช้ **Tailscale** (ฟรี) — เปิด HTTPS ของ Tailscale (`tailscale cert`) จะได้ใบรับรองที่มือถือเชื่อถืออยู่แล้วโดยไม่ต้องติดตั้ง CA

## 4. เข้าระบบจากนอกร้าน (Tailscale)
1. ติดตั้ง Tailscale บนเครื่อง Server และมือถือ/โน้ตบุ๊กของเจ้าของ login บัญชีเดียวกัน
2. เพิ่มชื่อเครื่องใน `SITE_ADDRESSES` เช่น `https://pos-server.tailXXXX.ts.net` แล้ว `docker compose up -d`
3. เข้าผ่าน `https://pos-server.tailXXXX.ts.net`
- **ห้าม** เปิดพอร์ต 5432 (PostgreSQL) หรือ 3000 ออกอินเทอร์เน็ต — compose นี้ไม่เปิดพอร์ตฐานข้อมูลเลย และพอร์ต 3000 ผูกกับ 127.0.0.1 เท่านั้น
- ไม่ต้อง port-forward ที่ Router

## 5. ตั้งค่าเครื่องพิมพ์
| แบบ | ตั้งค่า |
|---|---|
| ผ่านเบราว์เซอร์ (ง่ายสุด) | ติดตั้งไดรเวอร์เครื่องพิมพ์ใน Windows → ตั้งค่า → เครื่องพิมพ์ → วิธีพิมพ์ "ผ่านเบราว์เซอร์" → ตั้งเป็น Default printer, ขนาดกระดาษ 80/58 มม., ขอบ 0 · (Chrome/Edge: เปิดด้วย `--kiosk-printing` เพื่อไม่ต้องกดยืนยันทุกครั้ง) |
| LAN (ESC/POS) | ตั้ง IP ให้เครื่องพิมพ์ → วิธีพิมพ์ "ESC/POS ผ่าน LAN" → ใส่ IP พอร์ต 9100 |
| USB (ESC/POS) | ติดตั้ง Print Agent บนเครื่องที่ต่อเครื่องพิมพ์ (ดู `apps/print-agent/README.md`) → วิธีพิมพ์ "Print Agent" → URL `http://host.docker.internal:9123` (เครื่องเดียวกับ Server) หรือ `http://<IP>:9123` |

ใบเสร็จแบบ ESC/POS ถูกวาดเป็นภาพ จึงแสดงภาษาไทยและโลโก้ถูกต้องทุกรุ่นที่รองรับคำสั่ง `GS v 0`

## 6. เครื่องสแกนบาร์โค้ด USB
เสียบใช้ได้ทันที (ทำงานแบบคีย์บอร์ด) — ตั้งค่าเครื่องสแกนให้ส่ง **Enter** ต่อท้าย; ในหน้า POS ช่องค้นหาโฟกัสอัตโนมัติ (F2 เพื่อกลับไปที่ช่องค้นหา)

## 7. ติดตั้งแบบไม่ใช้ Docker (สำหรับนักพัฒนา)
ต้องมี Node.js ≥ 20 และ PostgreSQL 17 (หรือใช้ PostgreSQL ฝังตัวสำหรับพัฒนา):
```powershell
npm install
npm run db:start
```
(หน้าต่างใหม่)
```powershell
cd apps/server; copy .env.example .env; npx prisma migrate deploy; npm run seed; npm run dev
```
(หน้าต่างใหม่)
```powershell
npm run dev:web
```
เปิด http://localhost:5173 — ดู TESTING_GUIDE.md สำหรับข้อมูลตัวอย่าง (`npm run seed:demo` ใช้กับฐานข้อมูลพัฒนาเท่านั้น)
หมายเหตุ npm 11: ต้องอนุญาต install scripts ของ prisma/esbuild/embedded-postgres (`npm install-scripts approve <ชื่อแพ็กเกจ>`)
