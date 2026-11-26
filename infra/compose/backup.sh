#!/bin/sh
# Backups for the production stack (stage 7.4, PRD 9). Once a day at BACKUP_HOUR_UTC
# (18:00 UTC is 01:00 WIB): a logical dump kept for 7 days; on Sundays, or when there is
# none yet, a base backup kept for 14 days. With the WAL archived by postgres
# (archive_command) the base backups allow point-in-time recovery for 7 days or more.
set -eu
mkdir -p /backups/dump /backups/base /backups/wal

backup() {
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  echo "backup $stamp: dump"
  pg_dump -Fc -f "/backups/dump/setorsampah-$stamp.dump.part"
  mv "/backups/dump/setorsampah-$stamp.dump.part" "/backups/dump/setorsampah-$stamp.dump"
  if [ "$(date -u +%u)" = 7 ] || [ -z "$(ls -A /backups/base 2>/dev/null)" ]; then
    echo "backup $stamp: base backup"
    pg_basebackup -D "/backups/base/$stamp" -Ft -z -X none --checkpoint=fast
  fi
  find /backups/dump -name '*.dump' -mtime +7 -delete
  find /backups/base -mindepth 1 -maxdepth 1 -type d -mtime +14 -exec rm -rf {} +
  find /backups/wal -type f -mtime +14 -delete
  echo "backup $stamp: done"
}

# A first backup straight away, then daily.
backup
while true; do
  now_h=$(date -u +%H)
  now_m=$(date -u +%M)
  wait=$(( ((BACKUP_HOUR_UTC - ${now_h#0} + 24) % 24) * 3600 - ${now_m#0} * 60 ))
  [ "$wait" -le 0 ] && wait=$((wait + 86400))
  sleep "$wait"
  backup || echo "backup failed; trying again tomorrow"
done
