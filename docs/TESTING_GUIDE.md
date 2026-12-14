# คู่มือการทดสอบ (Testing Guide)

ไม่ต้องมี Docker หรือ PostgreSQL ติดตั้งในเครื่อง — เทสต์ใช้ **PostgreSQL 17 แบบฝังตัว** (`embedded-postgres`) ที่สร้าง/ลบฐานข้อมูลทดสอบเอง (พอร์ต 54329 / 54331) **ไม่ใช้ข้อมูลจริง**

## คำสั่ง
```powershell
npm test
```
(= unit tests ของ shared + integration tests ของ server)
```powershell
npm run test:e2e
```
(Playwright บน Microsoft Edge ที่ติดตั้งใน Windows; ใช้ Chromium ของ Playwright: `$env:PW_CHANNEL='chromium'; npx playwright install chromium` — ดาวน์โหลด ~150 MB)
```powershell
node --test apps/print-agent/test/
```

## ผลการทดสอบล่าสุด (2026-12-09)
| ชุด | จำนวน | ผล |
|---|---|---|
| `packages/shared` (unit) | 17 | ผ่านทั้งหมด |
| `apps/server` (integration, PostgreSQL จริง) | 46 | ผ่านทั้งหมด |
| `apps/web` E2E (Playwright + Edge) | 4 | ผ่านทั้งหมด |
| `apps/print-agent` | 2 | ผ่านทั้งหมด |

## ครอบคลุมตามข้อกำหนด
| กรณี | เทสต์ |
|---|---|
| เพิ่มสินค้า / หลายหน่วย / ยอดยกมา | core › สินค้าและบาร์โค้ด |
| เพิ่มบาร์โค้ด / บาร์โค้ดซ้ำ | core + E2E |
| ขายปกติ / หลายรายการ / หลายหน่วย | core › การขาย |
| เงินสด / โอน (ต้องยืนยันสลิป) / หลายช่องทาง | core › การขาย |
| ขายเชื่อ / เกินวงเงิน / รับชำระบางส่วน / เต็มจำนวน (ไม่สร้างยอดขายซ้ำ) | core › ลูกหนี้ + E2E |
| ตัดสต็อก + stock movement + ต้นทุน ณ เวลาขาย | core › การขาย |
| รับสินค้าเข้า / Weighted Average (10@20+10@30=25) / ค่าขนส่ง-ส่วนลดเข้าต้นทุน | inventory › รับสินค้าเข้า, shared |
| ต้นทุนบิลเก่าไม่เปลี่ยน | inventory |
| PO รับบางส่วน / รับหลายล็อต / ห้ามรับเกิน | inventory |
| FEFO + allocation ต่อบิล | inventory › ล็อต |
| สินค้าหมดอายุ (BLOCK/WARN) / ตัดทิ้ง | inventory |
| สินค้าไม่มีสต็อก → rollback ทั้งบิล | core |
| คืนสินค้าบางส่วน / ต้นทุนเดิม / คืนเงินสด / ของเสีย / บิลเชื่อหักหนี้ | inventory › คืนสินค้า |
| ปรับสต็อก / ตรวจนับ | inventory |
| ปิดกะ (แยกประเภทเงินสด, ส่วนต่าง) | inventory › กะเงินสด |
| คำนวณกำไร / รายงานค่าใช้จ่าย / Export CSV-XLSX | inventory |
| Offline queue / ส่งซ้ำ / ขัดแย้ง | inventory › Offline + E2E (ทดสอบมือ: ปิด Server กลางการขาย) |
| Duplicate request (3 คำขอพร้อมกัน key เดียว) | core |
| กดปุ่มชำระเงินรัว 3 ครั้ง | E2E |
| Concurrent (ขาย 15 บิลพร้อมกัน สต็อก 10) | core |
| Backup → Restore ลงฐานข้อมูลแยก → ข้อมูลตรง (ไทย/ทศนิยม 6 ตำแหน่ง) | inventory |
| ความปลอดภัย: ต้อง login, CSRF, hash รหัสผ่าน, RBAC, ซ่อนต้นทุน | core › ความปลอดภัย |
| ส่ง ESC/POS ไปเครื่องพิมพ์ LAN (จำลองพอร์ต 9100) | core › Print, print-agent |

## ทดสอบด้วยมือที่ทำแล้ว (เบราว์เซอร์ในเครื่องพัฒนา)
- Login → เปิดกะ → สแกน 4 รายการ → รับเงินสด → ทอนถูก → ใบเสร็จภาษาไทย
- ปิด Server ระหว่างขาย → รายการเข้า "รอบันทึก" (ไม่แสดงว่าสำเร็จ) → เปิด Server → ซิงก์อัตโนมัติได้เลขที่บิล
- เปิดทุกหน้าในเมนูโดยไม่มี error

## ยังไม่ได้ทดสอบ (ต้องทดสอบที่ร้านก่อนใช้งานจริง)
- `docker compose up` (เครื่องพัฒนาไม่มี Docker), Caddy HTTPS, pg_dump sidecar
- เครื่องพิมพ์ใบเสร็จจริง (58/80 มม.), Print Agent กับเครื่องพิมพ์ USB จริง
- กล้องมือถือจริงผ่าน HTTPS, เครื่องสแกน USB จริง
- Tailscale

## ข้อมูลตัวอย่างสำหรับพัฒนา
```powershell
cd apps/server; npm run seed:demo
```
สร้างผู้ใช้ `admin`/`cashier` (รหัสผ่านจาก `DEMO_PASSWORD`), สินค้า 8 รายการ, ลูกค้า 2 ราย — สคริปต์ไม่ทำงานเมื่อ `NODE_ENV=production` หรือมีบิลขายแล้ว **ห้ามใช้กับฐานข้อมูลร้านจริง**
