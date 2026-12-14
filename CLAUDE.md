# CLAUDE.md — GROCERY POS

ระบบขายหน้าร้าน + จัดการร้านขายของชำ (จุดขายเดียว, local-first, ภาษาไทย, THB, Asia/Bangkok)
อ่าน `PROGRESS.md` และ `docs/BUSINESS_LOGIC.md` ก่อนแก้ไขทุกครั้ง

## โครงสร้าง
```
packages/shared/   pricing engine, money (decimal.js), WAC, permissions, promptpay, barcode — ใช้ทั้ง server และ web
apps/server/       Express 5 + Prisma 6 (PostgreSQL 17) — src/{routes,services,lib,middleware}, prisma/, test/, scripts/
apps/web/          React 19 + Vite 7 + Tailwind 3 + PWA — src/{pages,components,lib}, e2e/
apps/print-agent/  Node ล้วน ส่ง ESC/POS ไปเครื่องพิมพ์ USB/LAN
apps/demo/         เดโม GitHub Pages: bundle โค้ด server ตัวจริง + PGlite (Postgres WASM) ให้รันในเบราว์เซอร์
docker/, Dockerfile, docker-compose.yml, docs/
```

## คำสั่งที่ใช้บ่อย
```
npm install                                  # (npm 11: npm install-scripts approve <pkg> ถ้าถูกบล็อก)
npm run db:start                             # PostgreSQL dev ฝังตัว :5433 (.dev-db/)
cd apps/server && npx prisma migrate deploy && npm run seed && npm run seed:demo
npm run dev:server                           # API :3000 (เสิร์ฟ apps/web/dist ด้วย)
npm run dev:web                              # Vite :5173 (proxy /api → :3000)
npm test                                     # shared unit + server integration (สร้าง DB ทดสอบเองที่ :54329)
npm run test:e2e                             # Playwright (Edge) — server+DB ของตัวเองที่ :3100/:54331
npx tsc --noEmit -p apps/server ; npx tsc --noEmit -p apps/web
```

## Coding standards
- TypeScript strict, Zod validate ทุก input ที่ route (`lib/validate.ts`: `moneyStr`, `qtyStr`, `decimalStr`, `uuid`)
- ข้อความแสดงผู้ใช้เป็นภาษาไทย; error ใช้ `AppError` (`lib/errors.ts`) พร้อม `code` ภาษาอังกฤษ
- เงิน/จำนวนใน API เป็น string; คำนวณด้วย `dec()/money()` จาก `@grocery-pos/shared` — **ห้ามใช้ number/float คำนวณเงิน**
- หน้าเว็บ: ทุกหน้าใช้ `QueryView` (loading/error/empty), ปุ่มที่ยิง API ใช้ `AsyncButton` (กันกดซ้ำ), การกระทำอันตรายใช้ `useConfirm`
- ตรวจสิทธิ์ทั้ง backend (`requirePerm`) และซ่อน UI (`can()`) — backend คือด่านจริง

## Database rules
- เปลี่ยน schema = สร้าง migration ใหม่เสมอ: `npx prisma migrate dev --create-only --name x` แล้ว `migrate deploy`
  (อย่ารัน `migrate dev` แบบ non-interactive — ค้าง) ห้ามแก้ migration ที่ deploy แล้ว
- CHECK constraints/partial index เพิ่มเองท้ายไฟล์ SQL ของ migration
- เงิน `Decimal(14,2)`, ต้นทุน/หน่วย `Decimal(18,6)`, จำนวน `Decimal(18,4)`, เวลา `Timestamptz`
- ต้นทุนเฉลี่ยปัจจุบันมีที่เดียว: `inventory_balances.average_cost`
- ข้อมูลการเงินห้ามลบ/แก้ย้อนหลัง — ใช้สถานะ VOIDED/CANCELLED + รายการปรับปรุง + audit log

## Business rules (ห้ามละเมิด)
1. เปลี่ยนสต็อกได้ **เฉพาะผ่าน `StockLedger`** (`services/inventory.ts`) — สร้าง stock_movement ทุกครั้ง, ล็อกแถวด้วย `StockLedger.lock()`
2. งานที่แตะเงิน/สต็อกต้องอยู่ใน `withTx()` เดียว (atomic) และล็อกแถวที่จำเป็น (`FOR UPDATE`/`FOR SHARE`)
3. ขาย/คืน ต้องมี idempotency key; ห้ามสร้างบิลซ้ำ
4. `sale_items.unit_cost_snapshot` ห้ามแก้ — กำไรย้อนหลังอ้างอิงค่านี้
5. WAC เปลี่ยนเฉพาะตอนรับเข้า (GR POSTED, คืนสินค้า, ยกเลิกบิล, ปรับเพิ่ม)
6. รับชำระหนี้ไม่ใช่ยอดขาย; ขายเชื่อไม่สร้าง payment
7. Pricing ต้องผ่าน `quoteCart()` ใน shared เท่านั้น (server และ web ใช้ตัวเดียวกัน)
8. ห้ามแสดงว่าขายสำเร็จก่อน server commit (offline = "รอบันทึก")
9. ห้ามอ้างว่าตรวจสลิปอัตโนมัติ
10. ซ่อนต้นทุน/กำไรจากผู้ไม่มีสิทธิ์ (`redactCost`, `redactProductCost`)

## Testing rules
- ทุก business rule ใหม่ต้องมี integration test ใน `apps/server/test/` (ใช้ helpers: `setupAdmin`, `createProduct`, `openSession`, `sell`, `balance`)
- เทสต์ใช้ DB ฝังตัวแยก — **ห้ามชี้ไปฐานข้อมูลจริง**
- หลังแก้สต็อก ให้ assert `GET /api/inventory/integrity` → ok
- รันให้ผ่านก่อนส่งงาน: `npm test` + `npm run test:e2e` + typecheck ทั้งสอง app

## ข้อควรระวัง
- Windows เครื่องนี้: Application Control บล็อก native binary → อย่าเปลี่ยนกลับไปใช้ rollup native / Tailwind 4
- embedded-postgres ต้อง `--encoding=UTF8` (ตั้งไว้ใน `scripts/embedded-pg.ts`) มิฉะนั้นภาษาไทยพัง
- `npm run build -w apps/server` ต้องหยุด dev server ก่อน (Prisma DLL ถูกล็อก)
- `seed:demo` สำหรับ dev เท่านั้น
- เอกสารใน `docs/` ต้องอัปเดตเมื่อเปลี่ยนกฎธุรกิจ/API
- เดโม (`apps/demo`) ใช้โค้ด server ชุดเดียวกัน — ถ้า server เพิ่ม import โมดูล Node ใหม่ ต้องเพิ่ม shim ใน `apps/demo/src/shims` + alias ใน `scripts/build-backend.mjs`
  ทดสอบ: `node apps/demo/scripts/build.mjs` แล้ว `node apps/demo/scripts/serve.mjs` → http://localhost:4173/grocery-pos/ ; push เข้า main = deploy อัตโนมัติ (GitHub Actions)
