#!/bin/sh
set -e
echo "[grocery-pos] รัน database migration..."
node ../../node_modules/prisma/build/index.js migrate deploy --schema prisma/schema.prisma
echo "[grocery-pos] ตรวจข้อมูลพื้นฐาน (roles/permissions/units)..."
node dist/prisma/seed.js
echo "[grocery-pos] เริ่มระบบ"
exec node dist/src/index.js
