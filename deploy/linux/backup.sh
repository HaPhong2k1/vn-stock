#!/usr/bin/env bash
# Sao lưu database SSI Hoàn Kiếm. Chạy tay: sudo ssi-hoankiem-backup
# (setup.sh đã cài để tự chạy 23:30 mỗi ngày). Giữ KEEP bản gần nhất.
set -euo pipefail
DB_NAME=${DB_NAME:-ssi_hoankiem}
DIR=${BACKUP_DIR:-/var/backups/ssi-hoankiem}
KEEP=${KEEP:-14}
mkdir -p "$DIR"; chmod 700 "$DIR"
F="$DIR/$DB_NAME-$(date +%Y%m%d-%H%M%S).dump"
runuser -u postgres -- pg_dump -Fc "$DB_NAME" > "$F.tmp"
chmod 600 "$F.tmp"; mv "$F.tmp" "$F"
ls -1t "$DIR"/*.dump 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm -f
echo "$(date '+%F %T') sao lưu xong: $F ($(du -h "$F" | cut -f1))"
