#!/usr/bin/env bash
# Chuyển toàn bộ dữ liệu (tài khoản, lệnh giấy, cảnh báo...) từ Neon về PostgreSQL trên máy chủ này.
#   sudo bash deploy/linux/migrate-from-neon.sh            # gộp: giữ dữ liệu đã có ở máy chủ
#   sudo bash deploy/linux/migrate-from-neon.sh --replace  # thay hẳn: xóa dữ liệu máy chủ rồi chép từ Neon
# Chuỗi kết nối Neon được hỏi khi chạy (không hiện ra màn hình, không lưu lại).
set -euo pipefail
APP=ssi-hoankiem
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ENV_FILE=/etc/$APP/env
[ "$(id -u)" = 0 ] || { echo "Hãy chạy bằng sudo"; exit 1; }
[ -f "$ENV_FILE" ] || { echo "Chưa cài đặt: chạy deploy/linux/setup.sh trước"; exit 1; }

echo "Dán chuỗi kết nối Neon (Render > Environment > DATABASE_URL), rồi Enter:"
read -rs SRC_URL; echo
[ -n "$SRC_URL" ] || { echo "Chưa nhập chuỗi kết nối"; exit 1; }

echo "Sao lưu database máy chủ trước khi chép..."
/usr/local/bin/$APP-backup || true

DATABASE_URL=$(grep '^DATABASE_URL=' "$ENV_FILE" | cut -d= -f2-)
cd "$ROOT/server"
SRC_URL="$SRC_URL" DATABASE_URL="$DATABASE_URL" node scripts/migrate-db.js "$@"
unset SRC_URL

if [ -d /run/systemd/system ]; then systemctl restart $APP && echo "Đã khởi động lại web."; fi
echo "Lưu ý: TẮT web trên Render (hoặc máy khác) đang dùng Neon, để người dùng chỉ vào một nơi."
