#!/usr/bin/env bash
# Cài đặt máy chủ SSI Hoàn Kiếm trên Ubuntu 24.04 (máy thuê trong nước, máy cá nhân, hoặc WSL trên Windows).
# Cách dùng (trong thư mục code, VD /opt/ssi-hoankiem):
#   sudo bash deploy/linux/setup.sh                       # chỉ mở trong máy (dùng kèm Cloudflare Tunnel)
#   sudo bash deploy/linux/setup.sh --tunnel              # + cài cloudflared để đưa web ra Internet không cần IP tĩnh
#   sudo bash deploy/linux/setup.sh --domain ssi.example.vn   # máy chủ có IP công khai + tên miền => tự cấp HTTPS
#   sudo bash deploy/linux/setup.sh --lan                 # cho máy khác trong mạng nội bộ vào http://IP:8080
# Chạy lại nhiều lần được: không tạo lại mật khẩu, không xóa dữ liệu.
set -euo pipefail

APP=ssi-hoankiem
APP_USER=ssi
DB_NAME=ssi_hoankiem
PORT=8080
ENV_DIR=/etc/$APP
ENV_FILE=$ENV_DIR/env
BACKUP_DIR=/var/backups/$APP
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

DOMAIN="" LAN=0 TUNNEL=0 NO_SYSTEMD=0
while [ $# -gt 0 ]; do
  case "$1" in
    --domain) DOMAIN="${2:-}"; shift ;;
    --lan) LAN=1 ;;
    --tunnel) TUNNEL=1 ;;
    --no-systemd) NO_SYSTEMD=1 ;;   # chỉ dùng để kiểm thử trong container
    *) echo "Tham số không hợp lệ: $1"; exit 1 ;;
  esac
  shift
done

say()  { printf '\n\033[1;36m=== %s ===\033[0m\n' "$*"; }
ok()   { printf '\033[1;32m%s\033[0m\n' "$*"; }
die()  { printf '\033[1;31mLỖI: %s\033[0m\n' "$*"; exit 1; }
rnd()  { tr -dc 'A-Za-z0-9' </dev/urandom | head -c "$1" || true; }

[ "$(id -u)" = 0 ] || die "Hãy chạy bằng sudo: sudo bash deploy/linux/setup.sh"
. /etc/os-release
[ "${ID:-}" = ubuntu ] || die "Script viết cho Ubuntu (máy này là ${PRETTY_NAME:-?})."
[ "${VERSION_ID%%.*}" -ge 22 ] || die "Cần Ubuntu 22.04 trở lên (máy này là $VERSION_ID)."
case "$ROOT" in /root/*) die "Code đang nằm trong /root (tài khoản chạy web không đọc được). Hãy clone vào /opt/$APP." ;; esac
[ -f "$ROOT/server/src/index.js" ] || die "Không thấy $ROOT/server/src/index.js — hãy chạy script từ thư mục code."
if [ $NO_SYSTEMD = 0 ] && [ ! -d /run/systemd/system ]; then
  die "Máy chưa bật systemd. Nếu là WSL: thêm vào /etc/wsl.conf 2 dòng
[boot]
systemd=true
rồi trong PowerShell chạy: wsl --shutdown , mở lại Ubuntu và chạy lại script này."
fi
svc() { [ $NO_SYSTEMD = 1 ] || systemctl "$@"; }

say "1/8 Cài phần mềm hệ thống"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q ca-certificates curl git postgresql ufw fail2ban >/dev/null
timedatectl set-timezone Asia/Ho_Chi_Minh 2>/dev/null || ln -sf /usr/share/zoneinfo/Asia/Ho_Chi_Minh /etc/localtime

say "2/8 Cài Node.js 22"
NODE_MAJOR=$(node -v 2>/dev/null | sed -E 's/^v([0-9]+).*/\1/' || echo 0)
if [ "${NODE_MAJOR:-0}" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null
  apt-get install -y -q nodejs >/dev/null
fi
ok "Node $(node -v)"

say "3/8 Tạo tài khoản hệ thống '$APP_USER' để chạy web (không chạy bằng root)"
id "$APP_USER" >/dev/null 2>&1 || useradd --system --home-dir "$ROOT" --shell /usr/sbin/nologin "$APP_USER"
mkdir -p "$ENV_DIR" "$BACKUP_DIR"
chmod 700 "$ENV_DIR"

say "4/8 Cơ sở dữ liệu PostgreSQL (chỉ nhận kết nối trong máy)"
svc enable --now postgresql
for i in $(seq 1 20); do runuser -u postgres -- pg_isready -q && break; sleep 1; done
runuser -u postgres -- pg_isready -q || die "PostgreSQL chưa chạy."
if [ -f "$ENV_FILE" ] && grep -q '^DATABASE_URL=' "$ENV_FILE"; then
  DB_PASS=$(grep '^DATABASE_URL=' "$ENV_FILE" | sed -E 's#.*//[^:]+:([^@]+)@.*#\1#')
  ADMIN_PASSWORD=$(grep '^ADMIN_PASSWORD=' "$ENV_FILE" | cut -d= -f2- || true)
  FIRST=0
else
  DB_PASS=$(rnd 24); ADMIN_PASSWORD=$(rnd 12); FIRST=1
fi
runuser -u postgres -- psql -qv ON_ERROR_STOP=1 -v u="$APP_USER" -v p="$DB_PASS" <<'SQL'
SELECT format('CREATE ROLE %I LOGIN', :'u') WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = :'u') \gexec
ALTER ROLE :"u" PASSWORD :'p';
SQL
runuser -u postgres -- psql -qtAc "SELECT 1 FROM pg_database WHERE datname='$DB_NAME'" | grep -q 1 \
  || runuser -u postgres -- createdb -O "$APP_USER" "$DB_NAME"
ok "Database $DB_NAME sẵn sàng"

say "5/8 File cấu hình $ENV_FILE"
HOST=127.0.0.1; [ $LAN = 1 ] && HOST=0.0.0.0
BEHIND_CF=0; [ $TUNNEL = 1 ] && BEHIND_CF=1
OLD_EXTRA=""
[ -f "$ENV_FILE" ] && OLD_EXTRA=$(grep -vE '^(DATABASE_URL|ADMIN_PASSWORD|PROVIDER|PORT|HOST|BEHIND_CLOUDFLARE|KEEPALIVE|NODE_ENV)=' "$ENV_FILE" | grep -v '^#' || true)
cat > "$ENV_FILE" <<EOF
# Cấu hình web SSI Hoàn Kiếm — CHỨA MẬT KHẨU, không gửi cho ai.
# Sửa xong chạy: sudo systemctl restart $APP
DATABASE_URL=postgresql://$APP_USER:$DB_PASS@127.0.0.1:5432/$DB_NAME
ADMIN_PASSWORD=$ADMIN_PASSWORD
PROVIDER=vps
PORT=$PORT
HOST=$HOST
BEHIND_CLOUDFLARE=$BEHIND_CF
KEEPALIVE=0
NODE_ENV=production
EOF
[ -n "$OLD_EXTRA" ] && printf '%s\n' "$OLD_EXTRA" >> "$ENV_FILE"
chmod 600 "$ENV_FILE"

say "6/8 Cài thư viện & build giao diện (vài phút)"
git config --global --add safe.directory "$ROOT" 2>/dev/null || true
npm ci --prefix "$ROOT/server" --omit=dev --no-audit --no-fund
npm ci --prefix "$ROOT/web" --no-audit --no-fund
npm run build --prefix "$ROOT/web"
mkdir -p "$ROOT/server/data"
chown -R "$APP_USER:$APP_USER" "$ROOT/server/data"

say "7/8 Dịch vụ tự chạy khi bật máy + tự khởi động lại khi lỗi"
cat > /etc/systemd/system/$APP.service <<EOF
[Unit]
Description=SSI Hoan Kiem web
After=network-online.target postgresql.service
Wants=network-online.target postgresql.service

[Service]
Type=simple
User=$APP_USER
WorkingDirectory=$ROOT/server
EnvironmentFile=$ENV_FILE
ExecStart=$(command -v node) --max-old-space-size=1536 src/index.js
Restart=always
RestartSec=5
LimitNOFILE=65535
NoNewPrivileges=true
ProtectSystem=full
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF
install -m 755 "$ROOT/deploy/linux/backup.sh" /usr/local/bin/$APP-backup
cat > /etc/cron.d/$APP-backup <<EOF
# Sao lưu database mỗi ngày 23:30 (giữ 14 bản gần nhất trong $BACKUP_DIR)
30 23 * * * root /usr/local/bin/$APP-backup >> /var/log/$APP-backup.log 2>&1
EOF
svc daemon-reload
svc enable $APP >/dev/null
svc restart $APP

say "8/8 Tường lửa, HTTPS, đường hầm"
if [ $NO_SYSTEMD = 0 ] && ! grep -qi microsoft /proc/version; then
  ufw allow OpenSSH >/dev/null
  [ -n "$DOMAIN" ] && { ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; }
  [ $LAN = 1 ] && ufw allow $PORT/tcp >/dev/null
  ufw --force enable >/dev/null
  svc enable --now fail2ban >/dev/null 2>&1 || true
  ok "Tường lửa: chỉ mở SSH${DOMAIN:+, 80, 443}$([ $LAN = 1 ] && echo ", $PORT")"
fi
if [ -n "$DOMAIN" ]; then
  apt-get install -y -q caddy >/dev/null
  cat > /etc/caddy/Caddyfile <<EOF
$DOMAIN {
  reverse_proxy 127.0.0.1:$PORT
}
EOF
  svc reload caddy || svc restart caddy
  ok "Caddy sẽ tự xin chứng chỉ HTTPS cho $DOMAIN (tên miền phải trỏ về IP máy này)"
fi
if [ $TUNNEL = 1 ] && ! command -v cloudflared >/dev/null; then
  ARCH=$(dpkg --print-architecture)
  curl -fsSL -o /tmp/cloudflared.deb "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-$ARCH.deb"
  dpkg -i /tmp/cloudflared.deb >/dev/null && rm -f /tmp/cloudflared.deb
  ok "Đã cài cloudflared $(cloudflared --version 2>/dev/null | awk '{print $3}')"
fi

if [ $NO_SYSTEMD = 0 ]; then
  printf 'Chờ web khởi động'
  for i in $(seq 1 30); do
    if curl -fs "http://127.0.0.1:$PORT/api/health" >/dev/null; then echo; ok "WEB ĐANG CHẠY: http://127.0.0.1:$PORT"; break; fi
    printf '.'; sleep 2
    [ "$i" = 30 ] && { echo; die "Web chưa chạy. Xem lỗi: sudo journalctl -u $APP -n 50"; }
  done
fi

echo
ok "CÀI ĐẶT XONG."
[ $FIRST = 1 ] && printf '\033[1;33mMật khẩu tài khoản "admin": %s  (ghi lại, đổi sau khi đăng nhập; lưu trong %s)\033[0m\n' "$ADMIN_PASSWORD" "$ENV_FILE"
[ -n "$DOMAIN" ] && echo "Truy cập: https://$DOMAIN"
[ $LAN = 1 ] && echo "Truy cập trong mạng nội bộ: http://$(hostname -I | awk '{print $1}'):$PORT"
[ $TUNNEL = 1 ] && echo "Đưa ra Internet (demo nhanh): cloudflared tunnel --url http://localhost:$PORT"
echo "Chuyển dữ liệu từ Neon sang: sudo bash $ROOT/deploy/linux/migrate-from-neon.sh"
