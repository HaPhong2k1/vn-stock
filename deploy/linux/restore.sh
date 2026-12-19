#!/usr/bin/env bash
# Khôi phục database từ một bản sao lưu.
#   sudo bash deploy/linux/restore.sh                 # liệt kê các bản sao lưu
#   sudo bash deploy/linux/restore.sh <file.dump>     # khôi phục bản đó (web tạm dừng ~1 phút)
set -euo pipefail
APP=ssi-hoankiem DB_NAME=${DB_NAME:-ssi_hoankiem} DIR=/var/backups/ssi-hoankiem
[ "$(id -u)" = 0 ] || { echo "Hãy chạy bằng sudo"; exit 1; }
if [ $# -lt 1 ]; then echo "Các bản sao lưu (mới nhất trước):"; ls -1t "$DIR"/*.dump; exit 0; fi
F="$1"; [ -f "$F" ] || F="$DIR/$1"; [ -f "$F" ] || { echo "Không thấy file $1"; exit 1; }
read -rp "Khôi phục $F? Dữ liệu hiện tại sẽ bị THAY THẾ (đã tự sao lưu trước). Gõ 'co' để tiếp tục: " A
[ "$A" = co ] || { echo "Đã hủy"; exit 0; }
/usr/local/bin/$APP-backup
HAS_SD=0; [ -d /run/systemd/system ] && HAS_SD=1
[ $HAS_SD = 1 ] && systemctl stop $APP
runuser -u postgres -- pg_restore --clean --if-exists -d "$DB_NAME" < "$F"
[ $HAS_SD = 1 ] && systemctl start $APP
echo "Đã khôi phục xong từ $F"
