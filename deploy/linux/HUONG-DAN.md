# Hướng dẫn dựng máy chủ Linux cho 100–200 người dùng

Mục tiêu: chạy web **SSI Hoàn Kiếm** trên máy chủ riêng, **database nằm ngay trên máy chủ** (bỏ Neon), nguồn giá vẫn là **VPS + DNSE**.
Làm theo 2 giai đoạn: **(A) tập dượt trên máy cá nhân** → **(B) thuê máy chủ trong nước** và chuyển hẳn sang.
Mọi lệnh ở giai đoạn A và B **giống hệt nhau**, nên tập xong A là làm B rất nhanh.

---

## 1. Linux là gì, tại sao máy chủ hay dùng Linux?

- **Linux** là một hệ điều hành giống Windows, nhưng **miễn phí**, nhẹ, rất ổn định, chạy hàng năm không cần khởi động lại. Khoảng 9/10 máy chủ web trên thế giới chạy Linux.
- **Ubuntu** là bản Linux phổ biến nhất, dễ dùng nhất. Ta dùng **Ubuntu 24.04 LTS** (LTS = được hỗ trợ bảo mật 5 năm, đến 2029).
- Máy chủ Linux thường **không có màn hình đồ họa**: bạn điều khiển bằng cách **gõ lệnh** từ máy tính của mình qua **SSH** (giống "Remote Desktop" nhưng chỉ có cửa sổ chữ).
  Bạn không cần thuộc lệnh: tài liệu này có sẵn từng lệnh, chỉ việc **chép – dán – Enter**.

Vài lệnh cơ bản sẽ gặp:

| Lệnh | Ý nghĩa |
|---|---|
| `sudo ...` | Chạy với quyền quản trị (như "Run as administrator"); sẽ hỏi mật khẩu của bạn |
| `cd /opt/ssi-hoankiem` | Đi vào thư mục |
| `ls` | Xem file trong thư mục |
| `nano tên-file` | Sửa file (lưu: `Ctrl+O` Enter, thoát: `Ctrl+X`) |
| `exit` | Thoát |

> Mẹo dán lệnh: trong cửa sổ Ubuntu/SSH trên Windows, **chuột phải = dán**.

---

## 2. Máy chủ sẽ gồm những gì

```
Người dùng (trình duyệt, điện thoại)
        │  https://ten-mien-cua-ban.vn
        ▼
┌───────────────────────── Máy chủ Ubuntu ─────────────────────────┐
│  Caddy (cổng 443)  — tự cấp & gia hạn chứng chỉ HTTPS miễn phí     │
│        │                                                           │
│        ▼                                                           │
│  Web SSI Hoàn Kiếm (Node.js, cổng 8080, chỉ nhận trong máy)        │
│        │                         │                                 │
│        ▼                         ▼                                 │
│  PostgreSQL (database)      Kết nối 1 lần tới VPS + DNSE           │
│  chỉ nhận kết nối trong máy  rồi chia giá cho TẤT CẢ người dùng    │
│  Sao lưu tự động 23:30                                              │
└────────────────────────────────────────────────────────────────────┘
```

Điểm quan trọng: **máy chủ lấy giá từ VPS một lần rồi phát cho mọi người**. 200 người dùng không làm tăng số lần gọi VPS/DNSE lên 200 lần.

Các file trong thư mục `deploy/linux/`:

| File | Làm gì |
|---|---|
| `setup.sh` | Cài đặt toàn bộ (Node.js, PostgreSQL, dịch vụ tự chạy, tường lửa, HTTPS, sao lưu tự động) |
| `migrate-from-neon.sh` | Chép toàn bộ dữ liệu từ Neon về database của máy chủ |
| `update.sh` | Cập nhật web lên bản mới trên GitHub |
| `backup.sh` | Sao lưu database (đã tự chạy 23:30 hằng ngày) |
| `restore.sh` | Khôi phục database từ bản sao lưu |

---

## 3. Phân tích tải: 100–200 người cần máy cỡ nào?

Đã **đo thử** (19/12/2026): 200 người đăng nhập cùng lúc, mỗi người mở bảng giá 100 mã + màn đặt lệnh (tự làm mới 5 giây/lần), dữ liệu giả lập liên tục:

| Chỉ số | Kết quả đo | Ghi chú |
|---|---|---|
| CPU | **~30% của 1 lõi** | Web chạy trên 1 lõi; còn dư nhiều |
| RAM của web | **~320 MB** | |
| Băng thông ra | **~220 KB/s ≈ 1,8 Mbit/s** tổng, ~1,1 KB/s mỗi người | |

Ước tính khi thị trường thật sôi động (nhiều lệnh hơn giả lập) và có dự phòng gấp 3–5 lần:

| | Tối thiểu (demo, ≤ 100 người) | **Khuyên dùng (200 người)** |
|---|---|---|
| CPU | 2 vCPU | **4 vCPU** |
| RAM | 4 GB | **8 GB** |
| Ổ cứng | 40 GB SSD | **80 GB SSD/NVMe** |
| Băng thông | 50 Mbit/s | **100 Mbit/s trong nước**, không giới hạn lưu lượng (hoặc ≥ 2 TB/tháng) |
| Hệ điều hành | Ubuntu 24.04 LTS | Ubuntu 24.04 LTS |
| IP | 1 IP tĩnh công khai | 1 IP tĩnh công khai |

Lưu lượng tháng ước tính: ~1,1 KB/s × 6 giờ giao dịch × 200 người × 22 ngày ≈ **100 GB/tháng** (cộng thêm lúc tải trang lần đầu). Gói thuê thông thường đều dư.

**Vì sao nên thuê máy chủ trong nước:** VPS và DNSE đặt máy ở Việt Nam → giá về nhanh hơn (độ trễ vài ms thay vì 30–80 ms nếu thuê ở nước ngoài); người dùng ở VN truy cập nhanh; thanh toán bằng chuyển khoản/VNĐ, không cần thẻ Visa.
Ví dụ nhà cung cấp (tự so sánh giá, cấu hình, hỗ trợ): Viettel IDC, VNPT IDC, FPT Cloud, CMC Cloud, BizFly Cloud, Vietnix, Long Vân… Khi thuê, chọn **"Cloud Server / VPS Linux – Ubuntu 24.04"**.

---

## 4. GIAI ĐOẠN A – Tập dượt trên máy Windows của bạn (WSL)

**WSL** là tính năng có sẵn của Windows 10/11 cho phép chạy **Ubuntu thật bên trong Windows**, không cần cài lại máy. Dùng để làm quen và demo.

> ⚠️ Máy cá nhân **chỉ nên dùng để demo / thử nghiệm**: tắt máy, mất điện, mất mạng hay cập nhật Windows là web dừng; mạng gia đình có tốc độ tải lên thấp. Cho 100–200 người dùng thật hãy chuyển sang giai đoạn B.

### A1. Tạm tắt bản web đang chạy trên Windows
Bản cũ (deploy/windows) đang dùng cổng 8080 và database Neon. Mở **PowerShell (Run as administrator)**:
```powershell
Stop-ScheduledTask SSI-HoanKiem-Web; Disable-ScheduledTask SSI-HoanKiem-Web
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | ? CommandLine -like '*src\index.js*' | % { Stop-Process -Id $_.ProcessId -Force }
```
(Muốn bật lại sau: `Enable-ScheduledTask SSI-HoanKiem-Web; Start-ScheduledTask SSI-HoanKiem-Web`)

### A2. Cài Ubuntu
Vẫn trong PowerShell (Administrator):
```powershell
wsl --install -d Ubuntu-24.04
```
Khởi động lại máy nếu được yêu cầu. Mở **Ubuntu 24.04** từ menu Start → đặt **tên đăng nhập** (chữ thường, VD `phong`) và **mật khẩu** (gõ không hiện chữ – bình thường).

Bật systemd (để web tự chạy): trong cửa sổ Ubuntu gõ
```bash
grep -q systemd=true /etc/wsl.conf 2>/dev/null || printf '[boot]\nsystemd=true\n' | sudo tee -a /etc/wsl.conf
```
Rồi trong PowerShell: `wsl --shutdown`, mở lại Ubuntu.

### A3. Lấy code về (repo riêng tư → dùng "Deploy key" chỉ-đọc)
Trong Ubuntu:
```bash
sudo ssh-keygen -t ed25519 -N "" -C "ssi-server" -f /root/.ssh/id_ed25519
sudo cat /root/.ssh/id_ed25519.pub
```
Chép dòng bắt đầu bằng `ssh-ed25519 ...` → mở GitHub repo **vn-stock** → **Settings → Deploy keys → Add deploy key** → dán vào, đặt tên (VD "Máy demo"), **không** tick "Allow write access" → Add key.

```bash
sudo ssh -o StrictHostKeyChecking=accept-new -T git@github.com
sudo git clone git@github.com:HaPhong2k1/vn-stock.git /opt/ssi-hoankiem
```
(Dòng đầu báo "successfully authenticated … does not provide shell access" là đúng.)

### A4. Cài đặt
```bash
cd /opt/ssi-hoankiem
sudo bash deploy/linux/setup.sh --tunnel
```
Chờ 3–10 phút. Cuối cùng sẽ hiện **"WEB ĐANG CHẠY"** và **mật khẩu tài khoản admin** → ghi lại.
Mở trình duyệt Windows: **http://localhost:8080** → đăng nhập `admin`.

> Nếu Windows không mở được localhost:8080: chạy lại `sudo bash deploy/linux/setup.sh --tunnel --lan` rồi vào `http://<IP hiện ra>:8080`.

### A5. (Tùy chọn) Chép dữ liệu thật từ Neon về để demo
```bash
sudo bash deploy/linux/migrate-from-neon.sh
```
Dán chuỗi `DATABASE_URL` của Neon (lấy ở Render → Environment) → Enter. Chuỗi không hiện ra màn hình và không được lưu lại.
Không ảnh hưởng gì tới Neon (chỉ **đọc** từ Neon).

### A6. Cho người khác vào thử qua Internet (không cần IP tĩnh, không cần mở cổng modem)
```bash
cloudflared tunnel --url http://localhost:8080
```
Sẽ hiện một địa chỉ dạng `https://abc-xyz.trycloudflare.com` → gửi cho người test. **Giữ cửa sổ này mở**; tắt là mất. Địa chỉ đổi mỗi lần chạy.
(Đường hầm nhanh này của Cloudflare chỉ dành cho thử nghiệm, không cam kết ổn định. Bản cố định có tên miền riêng: xem phụ lục.)

> Lưu ý WSL: giữ cửa sổ Ubuntu mở trong lúc demo (đóng hết cửa sổ thì Windows có thể tắt Ubuntu sau ít phút).

---

## 5. GIAI ĐOẠN B – Thuê máy chủ trong nước và chuyển hẳn sang

### B1. Thuê máy chủ
Chọn cấu hình ở mục 3, hệ điều hành **Ubuntu 24.04**. Nhà cung cấp sẽ gửi: **địa chỉ IP**, tài khoản (thường `root`) và mật khẩu.

### B2. Mua tên miền và trỏ về máy chủ
Mua tên miền (VD `ssihoankiem.vn`) ở nhà đăng ký bất kỳ → vào phần **Quản lý DNS** → thêm bản ghi:

| Loại | Tên | Giá trị |
|---|---|---|
| A | `@` (hoặc `web`) | IP máy chủ |

Đợi 5–30 phút để có hiệu lực.

### B3. Đăng nhập máy chủ từ máy tính của bạn
Trên Windows mở **PowerShell** (không cần Administrator):
```powershell
ssh root@<IP-may-chu>
```
Gõ `yes` lần đầu, rồi nhập mật khẩu nhà cung cấp gửi.

Tạo tài khoản quản trị riêng thay cho root (an toàn hơn), VD `phong`:
```bash
adduser phong
usermod -aG sudo phong
exit
```
Từ giờ đăng nhập bằng `ssh phong@<IP-may-chu>`.

### B4. Lấy code và cài đặt
Làm y như **A3** (tạo deploy key mới tên "Máy chủ chính"), rồi:
```bash
cd /opt/ssi-hoankiem
sudo bash deploy/linux/setup.sh --domain ssihoankiem.vn
```
Script tự: cài phần mềm, tạo database, chạy web như một dịch vụ (tự bật khi khởi động máy, tự chạy lại nếu lỗi), bật **tường lửa** (chỉ mở SSH, 80, 443), chặn dò mật khẩu SSH (**fail2ban**), cài **Caddy** lấy chứng chỉ **HTTPS** miễn phí, đặt lịch **sao lưu 23:30** hằng ngày.

Mở **https://ssihoankiem.vn** để kiểm tra.

### B5. Chuyển dữ liệu & chuyển người dùng (làm ngoài giờ giao dịch, VD tối hoặc cuối tuần)
1. Báo người dùng thời gian bảo trì (~15 phút).
2. **Tắt web trên Render** (Render → service → Settings → Suspend) và tắt bản Windows/WSL nếu còn chạy, để không ai ghi thêm vào Neon.
3. Trên máy chủ:
   ```bash
   sudo bash /opt/ssi-hoankiem/deploy/linux/migrate-from-neon.sh --replace
   ```
   `--replace` = xóa dữ liệu thử trên máy chủ rồi chép đúng nguyên trạng từ Neon. Script tự sao lưu trước khi chép; nếu lỗi giữa chừng thì tự hoàn tác.
4. Đăng nhập kiểm tra: tài khoản, danh mục, lệnh, cảnh báo còn đủ.
5. Gửi địa chỉ mới cho người dùng. Giữ Neon thêm 1–2 tuần cho chắc rồi mới xóa.

> Tài khoản admin: nếu database Neon đã có admin thì **dùng mật khẩu cũ**; mật khẩu do setup in ra chỉ dùng khi database còn trống.

---

## 6. Vận hành hằng ngày

| Việc | Lệnh |
|---|---|
| Xem web có đang chạy không | `sudo systemctl status ssi-hoankiem` |
| Xem nhật ký trực tiếp (Ctrl+C để thoát) | `sudo journalctl -u ssi-hoankiem -f` |
| Khởi động lại web | `sudo systemctl restart ssi-hoankiem` |
| Cập nhật bản mới từ GitHub | `sudo bash /opt/ssi-hoankiem/deploy/linux/update.sh` |
| Sao lưu ngay | `sudo ssi-hoankiem-backup` |
| Xem các bản sao lưu | `sudo bash /opt/ssi-hoankiem/deploy/linux/restore.sh` |
| Khôi phục một bản | `sudo bash /opt/ssi-hoankiem/deploy/linux/restore.sh <tên-file>` |
| Sửa cấu hình (VD thêm `TELEGRAM_BOT_TOKEN=...`) | `sudo nano /etc/ssi-hoankiem/env` rồi khởi động lại web |
| Xem CPU/RAM | `top` (thoát: `q`) |
| Xem dung lượng ổ | `df -h /` |
| Cập nhật bảo mật Ubuntu (Ubuntu đã tự làm hằng ngày) | `sudo apt update && sudo apt upgrade -y` |

Trang **Admin** trong web vẫn hiển thị số người online và băng thông.

**Sao lưu ra ngoài máy chủ (rất nên làm):** bản sao lưu đang nằm trên chính máy chủ (`/var/backups/ssi-hoankiem`). Định kỳ tải về máy bạn, VD mỗi tuần (chạy trên Windows PowerShell):
```powershell
scp phong@<IP-may-chu>:/tmp/ssi-backup.dump .\
```
(trước đó trên máy chủ chạy: `sudo cp "$(sudo ls -t /var/backups/ssi-hoankiem/*.dump | head -1)" /tmp/ssi-backup.dump && sudo chown $USER /tmp/ssi-backup.dump`)

---

## 7. Bảo mật – những gì đã có và nên làm thêm

Đã có sẵn sau `setup.sh`:
- Web chạy bằng tài khoản riêng `ssi`, **không** chạy bằng root.
- Database và cổng 8080 **chỉ nhận kết nối trong máy**; bên ngoài chỉ thấy cổng 443 (HTTPS) qua Caddy.
- Tường lửa `ufw`, chặn dò mật khẩu `fail2ban`, Ubuntu tự cài bản vá bảo mật.
- Mật khẩu database ngẫu nhiên 24 ký tự, nằm trong `/etc/ssi-hoankiem/env` chỉ root đọc được.

Nên làm thêm (sau khi đã quen):
1. **Đăng nhập SSH bằng khóa thay vì mật khẩu**, rồi tắt đăng nhập bằng mật khẩu và đăng nhập root.
2. Bật **snapshot/backup** của nhà cung cấp máy chủ (thường vài chục nghìn đồng/tháng).
3. Đổi mật khẩu admin web định kỳ; cấp quyền đúng vai trò (Quản trị / Thành viên / Người dùng).

---

## 8. Rủi ro cần biết trước khi mở cho 100–200 người

- **Nguồn dữ liệu không chính thức:** VPS và DNSE không cấp phép cho việc dùng API công khai này; họ có thể đổi hoặc chặn bất cứ lúc nào (như lần VPS nâng socket.io ngày 14/12/2026). Nếu phục vụ nhiều người / có thu phí, nên tìm hiểu **nguồn dữ liệu có bản quyền** (gói data feed chính thức từ sở giao dịch hoặc nhà cung cấp dữ liệu) và điều khoản sử dụng.
- **Dữ liệu cá nhân:** lưu tài khoản của nhiều người → cần tuân thủ quy định bảo vệ dữ liệu cá nhân (Nghị định 13/2023/NĐ-CP). Đặt máy chủ trong nước giúp đơn giản hơn.
- **Một máy chủ duy nhất:** máy chủ hỏng thì web dừng tới khi sửa. Có sao lưu hằng ngày + snapshot là khôi phục được trong khoảng 1 giờ.

---

## 9. Xử lý sự cố

| Hiện tượng | Kiểm tra / cách xử lý |
|---|---|
| `setup.sh` báo "Máy chưa bật systemd" | WSL: làm bước bật systemd ở A2 |
| Web không mở được | `sudo systemctl status ssi-hoankiem` và `sudo journalctl -u ssi-hoankiem -n 50` |
| HTTPS không lên / báo lỗi chứng chỉ | Tên miền đã trỏ đúng IP chưa (`ping ten-mien`); cổng 80 và 443 đã mở ở **tường lửa của nhà cung cấp** chưa; xem `sudo journalctl -u caddy -n 50` |
| "Mất kết nối nguồn" | Nhật ký có `[vps] connect_error` → máy chủ không ra được Internet / VPS đổi API (xem `docs/HUONG-DAN-API-VPS.md`) |
| Đăng nhập đúng mật khẩu vẫn bị từ chối sau khi chép từ Neon | Dùng mật khẩu admin **cũ** của Neon |
| `git clone` báo "Permission denied (publickey)" | Deploy key chưa thêm vào GitHub, hoặc quên `sudo` |
| Ổ cứng đầy | `df -h /`; xóa bớt bản sao lưu cũ trong `/var/backups/ssi-hoankiem` |

---

## Phụ lục – Đường hầm Cloudflare cố định (máy không có IP tĩnh)

Dùng khi muốn chạy lâu dài trên máy ở văn phòng/nhà mà không có IP tĩnh: cần tên miền quản lý DNS bằng Cloudflare (miễn phí).
1. Cloudflare → **Zero Trust → Networks → Tunnels → Create a tunnel** → chọn **Cloudflared** → đặt tên.
2. Chọn môi trường **Debian / 64-bit** → chép lệnh dạng `sudo cloudflared service install eyJ...` (chuỗi dài là **bí mật**) → chạy trên máy chủ.
3. Thêm **Public hostname**: tên miền của bạn → Service `HTTP` `localhost:8080`.
4. Trên máy chủ đảm bảo `/etc/ssi-hoankiem/env` có `BEHIND_CLOUDFLARE=1` (đã có nếu cài bằng `--tunnel`), rồi `sudo systemctl restart ssi-hoankiem`.
