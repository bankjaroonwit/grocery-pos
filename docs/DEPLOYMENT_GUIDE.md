# คู่มือ Deploy / อัปเดตระบบ

## Production checklist (ก่อนเปิดใช้จริง)
- [ ] `.env`: `POSTGRES_PASSWORD`, `SESSION_SECRET` (≥ 32 ตัว) เป็นค่าสุ่มใหม่ ไม่ใช่ค่าตัวอย่าง
- [ ] `SITE_ADDRESSES` มี IP คงที่ของ Server (และชื่อ Tailscale ถ้าใช้)
- [ ] Router ไม่ port-forward พอร์ตใด ๆ มาที่ Server
- [ ] สร้าง Admin แล้ว และสร้างบัญชีแยกให้พนักงานทุกคน (ไม่ใช้บัญชีร่วม)
- [ ] ทดสอบพิมพ์ใบเสร็จจากหน้า ตั้งค่า → เครื่องพิมพ์
- [ ] มือถือติดตั้งใบรับรองและสแกนได้
- [ ] กด "สำรองข้อมูลตอนนี้" → "ทดสอบกู้คืน" ผ่าน
- [ ] ต่อ External HDD และตั้ง `EXTRA_BACKUP_DIR`
- [ ] เครื่อง Server + Router ต่อ UPS
- [ ] ทดลองขาย/คืน/ปิดกะ 1 วันด้วยข้อมูลจริงก่อนเลิกใช้ระบบเดิม

## องค์ประกอบ (docker-compose.yml)
| Service | Image | พอร์ต | หน้าที่ |
|---|---|---|---|
| `db` | postgres:17-alpine | ไม่เปิด | ฐานข้อมูล (volume `pgdata`) |
| `app` | build จาก Dockerfile | 127.0.0.1:3000 | API + หน้าเว็บ + backup อัตโนมัติ |
| `caddy` | caddy:2-alpine | 80, 443 | HTTPS (CA ภายใน) + `/ca.crt` |
| `pgbackup` | postgres:17-alpine | - | pg_dump รายวัน |

ข้อมูลถาวร: volume `pgdata`, `caddy_data` และโฟลเดอร์ `./data/` (uploads, backups)

## อัปเดตเวอร์ชัน
```powershell
docker compose exec app node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>r.json()).then(console.log)"
```
1. สำรองข้อมูลก่อน (หน้าเว็บ → สำรองข้อมูลตอนนี้)
2. นำโค้ดเวอร์ชันใหม่มาแทน (git pull หรือคัดลอกไฟล์)
3. สร้างและเริ่มใหม่ — migration รันอัตโนมัติตอนเริ่ม container:
```powershell
docker compose up -d --build
```
4. ตรวจ log:
```powershell
docker compose logs -f app
```
ถ้ามีปัญหา: กู้คืนจาก backup ที่ทำในข้อ 1 ด้วยเวอร์ชันเดิม (ดู BACKUP_RESTORE_GUIDE.md)

## คำสั่งที่ใช้บ่อย
```powershell
docker compose ps
```
```powershell
docker compose logs --tail 200 app
```
```powershell
docker compose restart app
```
```powershell
docker compose exec app node dist/scripts/create-admin.js
```
```powershell
docker compose down
```
(`down` ไม่ลบข้อมูล — ห้ามใช้ `down -v` เพราะจะลบ volume ฐานข้อมูล)

## เริ่มอัตโนมัติเมื่อเปิดเครื่อง
ทุก service ตั้ง `restart: unless-stopped` — Windows: เปิด Docker Desktop อัตโนมัติเมื่อ login (และตั้ง Windows ให้ login อัตโนมัติ หรือใช้ Linux server)

## ความปลอดภัย (สรุป)
- รหัสผ่าน: scrypt + salt, ไม่มี plain text, ไม่มีรหัสผ่าน hardcode (Admin สร้างตอนติดตั้ง)
- Session: cookie httpOnly + SameSite=Strict + Secure (หลัง Caddy), หมดอายุ 12 ชม. (sliding), เพิกถอนทันทีเมื่อปิดผู้ใช้/เปลี่ยนรหัส
- CSRF: header บังคับ + ตรวจ Origin · Rate limit: login 20 ครั้ง/15 นาที, API 1,200 ครั้ง/นาที
- Validation: Zod ทุก endpoint, Prisma parameterized queries (กัน SQL injection), React escape output (กัน XSS), CSP ผ่าน helmet
- ไฟล์อัปโหลด: จำกัดชนิด/ขนาด + ตรวจ magic bytes, ต้อง login จึงเปิดได้
- Export CSV กัน formula injection
- ไม่มีข้อมูลลับส่งไป frontend (`/settings` ไม่มีรหัสผ่าน/secret)
- ฐานข้อมูลไม่เปิดพอร์ตออกนอก container network
