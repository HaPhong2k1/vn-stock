#!/usr/bin/env bash
# Cập nhật web lên bản mới nhất trên GitHub:  sudo bash deploy/linux/update.sh
set -euo pipefail
APP=ssi-hoankiem
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
[ "$(id -u)" = 0 ] || { echo "Hãy chạy bằng sudo"; exit 1; }
cd "$ROOT"
echo "=== Sao lưu database ===";    /usr/local/bin/$APP-backup || true
echo "=== Tải bản mới ===";          git pull --ff-only
echo "=== Cài thư viện & build ==="
npm ci --prefix server --omit=dev --no-audit --no-fund
npm ci --prefix web --no-audit --no-fund
npm run build --prefix web
install -m 755 deploy/linux/backup.sh /usr/local/bin/$APP-backup
echo "=== Khởi động lại ===";       systemctl restart $APP
for i in $(seq 1 30); do
  sleep 2
  if curl -fs http://127.0.0.1:8080/api/health >/dev/null; then echo "Đã cập nhật xong, web đang chạy."; exit 0; fi
done
echo "Web chưa chạy lại. Xem lỗi: sudo journalctl -u $APP -n 50"; exit 1
