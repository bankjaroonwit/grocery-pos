# PROGRESS — GROCERY POS

อัปเดตล่าสุด: 2026-12-09

## Phase ปัจจุบัน
Phase 0–6 เขียนโค้ดและเอกสารครบ — **รอทดสอบติดตั้งจริงที่ร้าน (Docker + ฮาร์ดแวร์)**

## เสร็จแล้ว
- [x] Monorepo: `packages/shared`, `apps/server`, `apps/web`, `apps/print-agent`
- [x] Prisma schema + migration `20261209111041_init` (+ CHECK constraints, partial unique indexes, trigram index)
- [x] Backend ครบทุกโมดูล (auth/RBAC/audit, สินค้า/บาร์โค้ด/ราคา/นำเข้า-ส่งออก, ขาย/ยกเลิก/คืน, ลูกค้า/ลูกหนี้, จัดซื้อ/รับสินค้า/เจ้าหนี้, สต็อก/ล็อต/FEFO/WAC/ตรวจนับ, กะเงินสด, รายจ่าย, โปรโมชั่น, รายงาน+export, backup/restore, print relay, sync history)
- [x] Frontend ครบทุกหน้า (PWA, POS + คีย์ลัด, offline queue, กล้องสแกน, ใบเสร็จ HTML/ESC-POS raster, PromptPay QR)
- [x] Print Agent (Windows share / device / lp / TCP)
- [x] Docker: Dockerfile, docker-compose (db/app/caddy/pgbackup), Caddy HTTPS ภายใน + /ca.crt
- [x] เอกสาร `docs/` 12 ไฟล์ + `CLAUDE.md` + README
- [x] เทสต์: shared 17, server 46, E2E 4 (Edge), print-agent 2 — ผ่านทั้งหมด
- [x] ทดสอบมือในเบราว์เซอร์: ขายจริง, Server ล่ม → คิว → ซิงก์, เปิดทุกหน้าไม่มี error

## ยังเหลือ / ต้องทำที่ร้าน
- [ ] `docker compose up -d --build` บนเครื่อง Server จริง (ยังไม่ได้รัน — เครื่องพัฒนาไม่มี Docker)
- [ ] ทดสอบเครื่องพิมพ์จริง 58/80 มม. (BROWSER / NETWORK / AGENT)
- [ ] ทดสอบมือถือ + ใบรับรอง CA + กล้อง, เครื่องสแกน USB, Tailscale
- [ ] งานถัดไปใน `docs/DEVELOPMENT_ROADMAP.md` (เช่น หักความเสียหายสต็อกในกำไรสุทธิ)

## ปัญหาที่พบ/ข้อควรรู้
- เครื่องนี้ไม่มี Docker/PostgreSQL → dev/test ใช้ `embedded-postgres` (initdb `--encoding=UTF8`)
- Windows Application Control บล็อก native rollup → ใช้ `rollup: npm:@rollup/wasm-node` ใน root devDependencies; Tailwind 3
- npm 11 บล็อก install scripts → `allowScripts` ใน root package.json / `npm install-scripts approve <pkg>`
- ห้ามรัน `prisma migrate dev` แบบ non-interactive (ค้าง) → `--create-only` แล้ว `migrate deploy`
- `npm run build -w apps/server` ต้องหยุด dev server ก่อน (Prisma DLL ถูกล็อก)

## คำสั่งที่ใช้ต่อ
```
npm run db:start                                   # PostgreSQL dev :5433
cd apps/server && npx prisma migrate deploy && npm run seed && npm run seed:demo
npm run dev:server   /   npm run dev:web
npm test             /   npm run test:e2e
```
