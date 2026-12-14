# สถาปัตยกรรมระบบ (System Architecture)

## ภาพรวม

```
 ┌───────────── เครือข่ายในร้าน (LAN / Wi-Fi) ─────────────┐
 │                                                          │
 │  คอมพิวเตอร์ POS ──┐                 มือถือ (สแกน/ดูข้อมูล) │
 │  (Browser/PWA)     │ HTTPS             (Browser/PWA)      │
 │                    ▼                         │            │
 │   ┌──────────── เครื่อง Server (Docker) ─────┴─────────┐  │
 │   │  Caddy :443 (TLS ภายใน) ──► app :3000 (Node/Express) │  │
 │   │                                  │                  │  │
 │   │                         PostgreSQL 17 (ไม่เปิดพอร์ต) │  │
 │   │  pgbackup (pg_dump รายวัน)       │                  │  │
 │   └──────────────────────────────────┼──────────────────┘  │
 │                                      ▼                     │
 │      เครื่องพิมพ์ใบเสร็จ LAN :9100  หรือ  Print Agent (USB) │
 └──────────────────────────────────────────────────────────┘
          ▲ Tailscale (VPN) สำหรับเข้าจากนอกร้าน — ไม่เปิดพอร์ตฐานข้อมูลออกอินเทอร์เน็ต
```

- **Local-first**: ทุกอย่างอยู่ในเครื่อง Server ของร้าน อินเทอร์เน็ตล่มก็ขายได้ตามปกติผ่าน LAN
- **แหล่งข้อมูลเดียว**: PostgreSQL เป็นฐานข้อมูลหลัก ส่วน IndexedDB ในเบราว์เซอร์ใช้เป็น *แคชรายการสินค้า* และ *คิวชั่วคราว* ตอน Server ล่มเท่านั้น
- **ไม่มีบริการคลาวด์/ค่าใช้จ่ายรายเดือน**: ใช้ซอฟต์แวร์โอเพนซอร์สทั้งหมด

## โครงสร้างโปรเจกต์ (Monorepo — npm workspaces)

| โฟลเดอร์ | หน้าที่ |
|---|---|
| `packages/shared` | โค้ดที่ใช้ร่วมกัน: เงิน/ทศนิยม (decimal.js), สูตรต้นทุนถัวเฉลี่ย, **Pricing Engine** (ราคา/โปรโมชั่น), สิทธิ์ RBAC, PromptPay QR, EAN-13 |
| `apps/server` | REST API (Express 5 + TypeScript + Zod + Prisma 6), backup, print relay |
| `apps/web` | React 19 + Vite 7 + Tailwind 3 + PWA (หน้าร้าน POS, จัดการร้าน, มือถือ) |
| `apps/print-agent` | โปรแกรมเล็ก (Node ล้วน) ส่ง ESC/POS ไปเครื่องพิมพ์ USB/Windows |
| `docker/` | Caddyfile, entrypoint, สคริปต์ pg_dump, init SQL |
| `docs/` | เอกสาร |

## เหตุผลการเลือกเทคโนโลยี (และจุดที่ปรับจากข้อกำหนด)

| เรื่อง | ตัดสินใจ | เหตุผล |
|---|---|---|
| Prisma | 6.19 (ไม่ใช่ 7) | API เสถียร, รองรับ interactive transaction + `$queryRaw ... FOR UPDATE` |
| Tailwind | 3.4 (ไม่ใช่ 4) | v4 ใช้ native binary ที่ Windows Application Control บล็อกได้ — v3 เป็น JS ล้วน |
| Rollup | `@rollup/wasm-node` | เหตุผลเดียวกัน (native binary ถูกบล็อกบนเครื่องพัฒนา) |
| รหัสผ่าน | scrypt (Node built-in) | ไม่ต้องพึ่ง native module, ปลอดภัยตามมาตรฐาน |
| Auth | Session cookie (httpOnly, SameSite=Strict) + ตาราง `auth_sessions` | เพิกถอนได้ทันที (ปิดผู้ใช้/เปลี่ยนรหัส), ไม่เก็บ token ใน JS |
| CSRF | SameSite=Strict + บังคับ header `X-Requested-With` + ตรวจ Origin | เหมาะกับ cookie auth แบบ same-origin |
| Backup | (1) JSONL.gz ของแอป + ทดสอบ restore อัตโนมัติ (2) pg_dump รายวันใน Docker | ชั้นแรกทดสอบได้ทุกที่และกู้คืนแบบตรวจสอบได้ ชั้นสองเป็นมาตรฐาน PostgreSQL |
| การพิมพ์ | Browser print **หรือ** ESC/POS แบบ "ภาพ raster" | วาดใบเสร็จเป็นภาพในเบราว์เซอร์ → ภาษาไทยถูกต้องทุกรุ่นโดยไม่พึ่ง code page |
| Dev DB | `embedded-postgres` (PostgreSQL 17 จริง) | เครื่องพัฒนาไม่มี Docker — production ใช้ `postgres:17-alpine` |

## ชั้นของ Backend

```
routes/*        → รับ HTTP, ตรวจสิทธิ์ (requirePerm), ตรวจข้อมูล (Zod)
services/*      → Business logic + Database transaction
  inventory.ts  → StockLedger: จุดเดียวที่แก้สต็อก (ล็อกแถว, FEFO, WAC, movement)
  sales.ts      → ขาย/ยกเลิกบิล (atomic, idempotent)
  returns.ts    → คืนสินค้า/คืนเงิน
  receivables.ts→ รับชำระหนี้
  purchasing.ts → PO, รับสินค้า, ต้นทุนรับเข้า, จ่ายผู้จำหน่าย
  stock.ts      → ปรับสต็อก, ตรวจนับ, integrity check
  cash.ts       → กะเงินสด
  reports.ts    → รายงานและสูตรกำไร
  backup.ts     → สำรอง/กู้คืน/ตั้งเวลา
lib/*           → errors, validate, audit, sequence (เลขที่เอกสาร), dates (Asia/Bangkok), settings, export
middleware/*    → auth (session+RBAC), CSRF, error handler
```

## Frontend

- `lib/api.ts` — fetch wrapper (cookie + CSRF header), แยก `NetworkError` (ติดต่อ Server ไม่ได้) กับ `ApiError` (Server ปฏิเสธ)
- `lib/context.tsx` — ผู้ใช้/สิทธิ์, การตั้งค่า, สถานะเชื่อมต่อ (เช็ค `/api/health` ทุก 10 วินาที), จำนวนรายการรอซิงก์
- `lib/catalog.ts` — ดึง `/catalog/pos/catalog` เก็บ IndexedDB, ค้นหา/สแกนในเครื่อง (เร็ว และใช้ได้ตอน offline)
- `lib/offline.ts`, `lib/sync.ts` — คิว offline + ส่งซ้ำด้วย idempotency key
- `lib/receipt.ts` — ใบเสร็จ (HTML/Canvas→ESC/POS), PromptPay QR
- POS คำนวณยอดด้วย **Pricing Engine ตัวเดียวกับ Server** (`packages/shared/src/pricing.ts`) และส่ง `expectedTotal` ให้ Server ตรวจซ้ำ — ถ้าไม่ตรง Server ปฏิเสธ (`PRICE_CHANGED`)

## Offline (ดูรายละเอียดใน BUSINESS_LOGIC.md §9)

| สถานการณ์ | พฤติกรรม |
|---|---|
| อินเทอร์เน็ตล่ม แต่ Server ทำงาน | ทุกอย่างทำงานปกติผ่าน LAN (ไม่มีส่วนใดพึ่งอินเทอร์เน็ต) |
| Server ล่ม | หน้าเว็บยังเปิดได้ (PWA cache), แถบสถานะเป็น "Server ออฟไลน์", การขายถูกเก็บเป็น **"รอบันทึก"** ใน IndexedDB (ไม่แสดงว่าสำเร็จ, ไม่พิมพ์ใบเสร็จ) |
| Server กลับมา | ส่งคิวอัตโนมัติ (ตอนเปิดแอป, เมื่อสถานะกลับมาออนไลน์, ทุก 30 วินาที) ด้วย idempotency key เดิม → ไม่เกิดบิลซ้ำ; ข้อมูลขัดแย้ง → สถานะ CONFLICT ให้ผู้ใช้เลือก |
