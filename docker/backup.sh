#!/bin/sh
# สำรองข้อมูลชั้นที่ 2 ด้วย pg_dump (custom format) วันละครั้ง + ลบไฟล์เก่าตาม BACKUP_RETENTION_DAYS
# (ชั้นที่ 1 คือ backup ของแอปที่ตั้งเวลาได้จากหน้าเว็บ)
set -eu
mkdir -p /backups/pgdump
while true; do
  NOW=$(date +%H:%M)
  TODAY=$(date +%Y%m%d)
  FILE="/backups/pgdump/grocery_pos-$TODAY.dump"
  if [ "$NOW" \> "${PGDUMP_TIME:-03:00}" ] && [ ! -f "$FILE" ]; then
    echo "[pg_dump] $(date) start"
    if pg_dump -Fc -f "$FILE.tmp" && pg_restore --list "$FILE.tmp" > /dev/null; then
      mv "$FILE.tmp" "$FILE"
      echo "[pg_dump] ok $(du -h "$FILE" | cut -f1)"
      if [ -n "${EXTRA_COPY_DIR:-}" ] && [ -d "$EXTRA_COPY_DIR" ]; then cp "$FILE" "$EXTRA_COPY_DIR/" || echo "[pg_dump] copy to extra dir failed"; fi
    else
      echo "[pg_dump] FAILED"; rm -f "$FILE.tmp"
    fi
    find /backups/pgdump -name '*.dump' -mtime +"${BACKUP_RETENTION_DAYS:-30}" -delete
  fi
  sleep 300
done
