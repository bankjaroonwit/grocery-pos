# คู่มือสำรองและกู้คืนข้อมูล (Backup & Restore)

## ระบบสำรองข้อมูล 2 ชั้น
| ชั้น | อะไร | เมื่อไร | เก็บที่ |
|---|---|---|---|
| 1. Backup ของแอป | ทุกตารางธุรกิจ + ไฟล์อัปโหลด (รูปสินค้า โลโก้ หลักฐานรายจ่าย) เป็น `gpos-YYYYMMDD-HHMMSS-*.jsonl.gz` + SHA-256 | อัตโนมัติวันละครั้งตามเวลาที่ตั้ง (ค่าเริ่มต้น 02:00) และกดเองได้ | `data/backups/` (+ สำเนาไป `EXTRA_BACKUP_DIR`) |
| 2. pg_dump | ฐานข้อมูลทั้งก้อน (`.dump` custom format) ตรวจด้วย `pg_restore --list` ทุกครั้ง | วันละครั้ง (`PGDUMP_TIME` ค่าเริ่มต้น 03:00) | `data/backups/pgdump/` (+ `EXTRA_BACKUP_DIR`) |

- เก็บย้อนหลังตามจำนวนวันที่ตั้ง (ค่าเริ่มต้น 30 วัน) ไฟล์เก่าถูกลบอัตโนมัติ
- หน้าแดชบอร์ด/หน้าสำรองข้อมูลแจ้งเตือนเมื่อ backup ล้มเหลว หรือไม่มี backup สำเร็จเกิน 36 ชั่วโมง
- **นอกสถานที่**: ให้คัดลอก `data/backups` ไป External HDD ที่ถอดเก็บที่บ้าน/NAS/คลาวด์ส่วนตัวสัปดาห์ละครั้ง (ไฟล์มีข้อมูลลูกค้าและการเงิน — เก็บในที่ปลอดภัย, เข้ารหัสถ้าเป็นไปได้)

## ตั้งค่า
- หน้าเว็บ: ตั้งค่า → สำรองข้อมูล (เวลา, จำนวนวันที่เก็บ, โฟลเดอร์สำเนา — ใน Docker ใช้ `/mnt/extra-backup`)
- `.env`: `EXTRA_BACKUP_DIR`, `PGDUMP_TIME`, `BACKUP_RETENTION_DAYS`

## ทดสอบการกู้คืน (ทำอย่างน้อยเดือนละครั้ง)
หน้า "สำรองข้อมูล" → กด **"ทดสอบกู้คืน"** ที่ไฟล์ล่าสุด
ระบบจะ: ตรวจ checksum → กู้คืนลงฐานข้อมูลทดสอบ `grocery_pos_restore_test` (แยกจากข้อมูลจริง) → เปรียบเทียบจำนวนแถว ยอดขาย สต็อก → บันทึกผลในประวัติ
(มีเทสต์อัตโนมัติ `inventory.test.ts › สำรองข้อมูล → กู้คืน...` ยืนยันว่าข้อมูลภาษาไทยและทศนิยมกู้คืนได้ตรง)

## กู้คืนลงระบบจริง (เมื่อเครื่องเสีย/ข้อมูลเสียหาย)
> ข้อมูลปัจจุบันจะถูกแทนที่ทั้งหมด — ระบบสำรองข้อมูลปัจจุบันให้อัตโนมัติก่อนกู้คืน

### ก. จากไฟล์ Backup ของแอป (แนะนำ)
```powershell
docker compose stop caddy
```
```powershell
docker compose exec app node dist/scripts/restore.js /data/backups/gpos-20261209-020000-auto.jsonl.gz --yes
```
```powershell
docker compose start caddy
```
- ไฟล์ต้องอยู่ใน `data/backups/` (mount เป็น `/data/backups` ใน container)
- เวอร์ชันฐานข้อมูล (migration) ต้องตรงกับไฟล์ — ถ้าย้ายไปเครื่องใหม่ ให้ติดตั้งระบบเวอร์ชันเดียวกันก่อน
- ผู้ใช้ทุกคนต้อง login ใหม่

### ข. จาก pg_dump
```powershell
docker compose stop app caddy
```
```powershell
docker compose exec db sh -c "dropdb -U grocery grocery_pos && createdb -U grocery grocery_pos"
```
```powershell
docker compose exec db pg_restore -U grocery -d grocery_pos /backups/pgdump/grocery_pos-20261209.dump
```
(service `db` mount `./data/backups` ไว้ที่ `/backups` แบบอ่านอย่างเดียวแล้ว)
```powershell
docker compose start app caddy
```

### ค. ย้ายไปเครื่องใหม่
1. ติดตั้งระบบตาม INSTALLATION_GUIDE.md (เวอร์ชันเดียวกัน) แต่ยังไม่ต้องสร้าง Admin
2. คัดลอกไฟล์ backup ล่าสุดไปไว้ที่ `data/backups/`
3. รันคำสั่งข้อ ก.
4. ตรวจยอดขาย/สต็อกล่าสุดในแดชบอร์ด และเรียก `GET /api/inventory/integrity` (หรือดูจากรายงาน)

## ข้อแนะนำ
- ใช้ **UPS** กับเครื่อง Server และ Router
- อย่าปิดเครื่องโดยการดึงปลั๊ก — สั่ง `docker compose down` หรือ Shutdown ปกติ
- เก็บ `.env` (รหัสผ่าน) ไว้ในที่ปลอดภัยแยกจาก backup
