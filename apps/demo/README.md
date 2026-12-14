# เดโมบน GitHub Pages

https://bankjaroonwit.github.io/grocery-pos/ — ผู้ใช้ `admin` (เจ้าของร้าน) หรือ `cashier` (แคชเชียร์) รหัสผ่าน `demo1234`

## ทำงานอย่างไร
ไม่มีเครื่อง Server: โค้ด API ของ `apps/server` **ชุดเดียวกับระบบจริง** (routes, services, กฎธุรกิจ, Prisma) ถูก bundle ให้รันในเบราว์เซอร์
- ฐานข้อมูล: [PGlite](https://pglite.dev) — PostgreSQL ตัวจริงคอมไพล์เป็น WebAssembly เก็บข้อมูลใน IndexedDB, ใช้ migration SQL ชุดเดียวกับระบบจริง
- Prisma: client รุ่น query compiler (WASM) + driver adapter ของ PGlite (`scripts/generate.mjs`)
- Express/Node API ที่ใช้ในเบราว์เซอร์ไม่ได้ ถูกแทนด้วย shim ใน `src/shims/` (Express ขนาดเล็ก, crypto, fs ในหน่วยความจำ, multer)
- หน้าเว็บ (`apps/web`) build ด้วย `VITE_DEMO=1`: ส่งคำขอ API เข้า backend ในหน้าเดียวกันแทน `fetch('/api')`

## ข้อจำกัดของเดโม
- ข้อมูลอยู่ในเบราว์เซอร์เครื่องนั้นเท่านั้น (ล้างแคช/โหมดไม่ระบุตัวตน = หาย) ไม่มีการสำรองข้อมูล — **ห้ามใช้เปิดร้านจริง**
- เปิดได้ทีละแท็บ (PGlite บน IndexedDB ใช้หลายแท็บพร้อมกันไม่ได้)
- ใช้ไม่ได้: สำรอง/กู้คืน, พิมพ์ผ่าน LAN/Print Agent (พิมพ์ผ่านเบราว์เซอร์ได้), ปิดพิมพ์อัตโนมัติไว้
- โหลดครั้งแรกประมาณ 5–8 MB (บีบอัดแล้ว)

## Build / ทดสอบในเครื่อง
```powershell
node apps/demo/scripts/build.mjs
```
```powershell
node apps/demo/scripts/serve.mjs
```
เปิด http://localhost:4173/grocery-pos/ — push เข้า `main` แล้ว GitHub Actions (`.github/workflows/demo-pages.yml`) จะ build และ deploy ให้เอง
