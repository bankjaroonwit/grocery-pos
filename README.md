# GROCERY POS

ระบบขายหน้าร้านและจัดการร้านขายของชำขนาดกลาง — ทำงานในร้าน (local-first) ใช้ได้แม้อินเทอร์เน็ตล่ม

**ความสามารถ**: POS (สแกนบาร์โค้ด, ราคาปลีก/ส่ง/ตามจำนวน, โปรโมชั่น, เงินสด/โอน PromptPay/ขายเชื่อ/หลายช่องทาง), ใบเสร็จความร้อน 58/80 มม., สินค้าหลายหน่วยหลายบาร์โค้ด, สต็อก+ล็อต+วันหมดอายุ (FEFO), ต้นทุนถัวเฉลี่ยเคลื่อนที่, จัดซื้อ/รับสินค้า/เจ้าหนี้, ลูกค้า/ลูกหนี้, คืนสินค้า, รายจ่าย, กะเงินสด, รายงานกำไร + Excel/CSV, RBAC + Audit log, Offline queue, Backup/Restore, มือถือสแกนด้วยกล้อง (PWA)

## ลองใช้ (เดโมออนไลน์)
**https://bankjaroonwit.github.io/grocery-pos/** — เข้าด้วย `admin` หรือ `cashier` รหัสผ่าน `demo1234`

เดโมคือระบบจริงทั้งตัว (โค้ด API, กฎธุรกิจ, PostgreSQL) รันในเบราว์เซอร์ด้วย WebAssembly ข้อมูลเก็บในเบราว์เซอร์ของผู้เปิดเท่านั้น
ใช้ลองระบบได้ แต่ **ห้ามใช้เปิดร้านจริง** (ไม่มีสำรองข้อมูล, ล้างแคชเบราว์เซอร์แล้วข้อมูลหาย) รายละเอียด: [apps/demo/README.md](apps/demo/README.md)

## เริ่มต้น
- ติดตั้งที่ร้าน (Docker): [docs/INSTALLATION_GUIDE.md](docs/INSTALLATION_GUIDE.md)
- วิธีใช้งาน: [docs/USER_GUIDE.md](docs/USER_GUIDE.md)
- นักพัฒนา: [CLAUDE.md](CLAUDE.md), [docs/SYSTEM_ARCHITECTURE.md](docs/SYSTEM_ARCHITECTURE.md)

```powershell
copy .env.example .env
```
```powershell
docker compose up -d --build
```
เปิด `https://localhost` → สร้างบัญชีผู้ดูแลระบบ

## เอกสาร
| | |
|---|---|
| [SYSTEM_ARCHITECTURE](docs/SYSTEM_ARCHITECTURE.md) | สถาปัตยกรรมและเหตุผลการเลือกเทคโนโลยี |
| [DATABASE_SCHEMA](docs/DATABASE_SCHEMA.md) / [ER_DIAGRAM](docs/ER_DIAGRAM.md) | ฐานข้อมูล |
| [BUSINESS_LOGIC](docs/BUSINESS_LOGIC.md) | กฎการขาย สต็อก ต้นทุน ลูกหนี้ สูตรกำไร |
| [API_DOCUMENTATION](docs/API_DOCUMENTATION.md) | REST API |
| [INSTALLATION_GUIDE](docs/INSTALLATION_GUIDE.md) / [DEPLOYMENT_GUIDE](docs/DEPLOYMENT_GUIDE.md) | ติดตั้ง/อัปเดต |
| [BACKUP_RESTORE_GUIDE](docs/BACKUP_RESTORE_GUIDE.md) | สำรอง/กู้คืน |
| [USER_GUIDE](docs/USER_GUIDE.md) | คู่มือผู้ใช้ |
| [TESTING_GUIDE](docs/TESTING_GUIDE.md) | การทดสอบและผลล่าสุด |
| [KNOWN_LIMITATIONS](docs/KNOWN_LIMITATIONS.md) / [DEVELOPMENT_ROADMAP](docs/DEVELOPMENT_ROADMAP.md) | ข้อจำกัดและแผนต่อไป |
