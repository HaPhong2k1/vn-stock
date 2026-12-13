# Chạy SSI Hoàn Kiếm trên máy tính ở chi nhánh + Cloudflare Tunnel

Mô hình: một máy Windows ở chi nhánh chạy web 24/7. **Cloudflare Tunnel** (miễn phí) đưa web ra Internet bằng một
kết nối *chiều ra* từ máy này tới Cloudflare — **không cần mở cổng modem/router, không cần IP tĩnh**, không giới hạn
băng thông như Render. Database vẫn là **Neon** như cũ nên không mất tài khoản, lệnh, danh mục, cảnh báo.

```
Người dùng ──HTTPS──> Cloudflare ──(tunnel, máy chi nhánh tự kết nối ra)──> cloudflared ──> server 127.0.0.1:8080 ──> Neon
```

> ⚠️ **Trước khi làm:** máy nằm trong mạng của SSI. Hãy báo và xin phép bộ phận IT/an toàn thông tin của chi nhánh.
> Nên dùng một máy riêng (không dùng chung máy làm việc), lý tưởng là nối vào mạng khách/VLAN tách khỏi mạng nghiệp vụ.

---

## Bước 0 — Chuẩn bị

| Cần có | Ghi chú |
|---|---|
| Máy Windows 10/11 64-bit, ≥ 8 GB RAM, ổ SSD | Bật liên tục. Nên có **UPS** (bộ lưu điện) |
| Internet ổn định | Chỉ cần kết nối chiều ra |
| **Tên miền** riêng (VD `ssihoankiem.vn`, `.com`) | Mua ở nhà đăng ký Việt Nam (Mắt Bão, PA Việt Nam, iNET, Nhân Hoà…) — **trả bằng chuyển khoản / thẻ ATM nội địa, không cần Visa** |
| Tài khoản **Cloudflare** miễn phí | Đăng ký bằng email tại cloudflare.com, gói **Free** không cần thẻ |
| Biến môi trường đang dùng trên Render | `DATABASE_URL`, `ADMIN_PASSWORD` (và `TELEGRAM_BOT_TOKEN` nếu có) |

**Lấy `DATABASE_URL`:** Render > vn-stock > *Environment*. Nếu Render không cho xem do đang bị khoá: vào
**console.neon.tech** > project > **Connect** > chọn branch chính, Compute **Primary** > chép chuỗi `postgresql://…`.

**Cài đặt BIOS (khuyến nghị):** bật *Restore on AC Power Loss = Power On* để máy tự bật lại khi có điện.

---

## Bước 1 — Cài phần mềm

1. **Node.js 22 LTS**: tải bản *Windows Installer (.msi)* tại https://nodejs.org → cài mặc định.
2. **Git for Windows**: https://git-scm.com/download/win → cài mặc định.
3. **cloudflared**: tải `cloudflared-windows-amd64.msi` tại
   https://github.com/cloudflare/cloudflared/releases/latest → cài mặc định.

## Bước 2 — Tải mã nguồn

Mở **PowerShell bằng "Run as administrator"** (chuột phải menu Start > Terminal (Admin)):

```powershell
cd C:\
git clone https://github.com/HaPhong2k1/vn-stock.git ssi-hoankiem
cd C:\ssi-hoankiem
```

Repo đang để riêng tư (private) nên Git sẽ mở trình duyệt để đăng nhập GitHub — đăng nhập tài khoản chủ repo.

## Bước 3 — Cài đặt server

Vẫn trong PowerShell (Admin), tại `C:\ssi-hoankiem`:

```powershell
powershell -ExecutionPolicy Bypass -File deploy\windows\setup.ps1
```

- **Lần chạy đầu** script tạo file `deploy\windows\.env` và mở Notepad: điền `DATABASE_URL=` và `ADMIN_PASSWORD=`
  (chép từ Render/Neon), **lưu lại**, rồi **chạy lại lệnh trên**.
- Lần chạy thứ hai script sẽ: kiểm tra mạng (Neon, VPS, DNSE, Cloudflare) → cài thư viện, build giao diện →
  tắt chế độ ngủ → tạo tác vụ **SSI-HoanKiem-Web** tự chạy khi Windows khởi động (không cần đăng nhập) → chạy thử.
- Thấy dòng xanh **"Server đang chạy"** là xong. Mở `http://127.0.0.1:8080` trên chính máy này để thử đăng nhập.
- Nếu báo **BỊ CHẶN** cổng 5432 (Neon): nhờ IT mở chiều ra tới địa chỉ Neon cổng 5432.

## Bước 4 — Đưa web ra Internet bằng Cloudflare Tunnel

### 4.1. Đưa tên miền về Cloudflare
1. Đăng nhập https://dash.cloudflare.com > **Add a domain** > nhập tên miền > chọn gói **Free**.
2. Cloudflare cho 2 *nameserver* (dạng `xxx.ns.cloudflare.com`). Vào trang quản lý tên miền ở nhà đăng ký,
   **đổi nameserver** sang 2 địa chỉ đó. Chờ Cloudflare báo **Active** (vài phút – vài giờ).

### 4.2. Tạo tunnel
1. Trong Cloudflare vào **Zero Trust** (menu trái) > **Networks** > **Tunnels** > **Create a tunnel** > chọn **Cloudflared**.
   Lần đầu vào Zero Trust có thể phải đặt tên "team" và chọn gói **Free**.
2. Đặt tên tunnel, VD `ssi-hoankiem` > **Save**.
3. Chọn môi trường **Windows** > chép lệnh dạng `cloudflared.exe service install eyJhIjoi...` (chuỗi dài là *token* — bí mật,
   không gửi cho ai). Dán và chạy lệnh đó trong **PowerShell (Admin)**. Trang Cloudflare sẽ hiện tunnel **Connected**.
4. **Next** > thêm **Public hostname**:
   - *Subdomain*: để trống (dùng luôn tên miền) hoặc `web`
   - *Domain*: chọn tên miền của bạn
   - *Service*: **HTTP** — URL: `localhost:8080`
   > **Save**.
5. Mở `https://<tên miền>` trên điện thoại (4G) để kiểm tra. HTTPS do Cloudflare cấp tự động.

> Nếu trang Zero Trust bắt nhập thẻ thanh toán: báo lại để dùng cách tạo tunnel bằng dòng lệnh
> (`cloudflared tunnel login` …), cách này không đi qua Zero Trust.

`cloudflared` được cài thành **Windows Service** nên tự chạy khi máy khởi động, cùng với tác vụ SSI-HoanKiem-Web.

## Bước 5 — Chuyển người dùng sang địa chỉ mới
- Gửi địa chỉ mới cho khách hàng. Tài khoản, mật khẩu, lệnh, danh mục giữ nguyên (cùng database Neon).
- **Tắt dịch vụ trên Render** (Settings > Suspend/Delete) để hai server không cùng ghi vào một database.

---

## Vận hành hằng ngày

| Việc | Cách làm |
|---|---|
| **Cập nhật bản mới** (thay cho "Deploy latest commit") | PowerShell (Admin): `cd C:\ssi-hoankiem` rồi `powershell -ExecutionPolicy Bypass -File deploy\windows\update.ps1` |
| Xem nhật ký server | `C:\ssi-hoankiem\deploy\windows\logs\server.log` |
| Khởi động lại server | Task Scheduler > *SSI-HoanKiem-Web* > End rồi Run — hoặc khởi động lại máy |
| Kiểm tra tunnel | Cloudflare Zero Trust > Networks > Tunnels: trạng thái **Healthy** |
| Sửa mật khẩu/biến môi trường | Mở Notepad **bằng quyền Admin** > mở `deploy\windows\.env` > sửa > khởi động lại server |
| Theo dõi tải, băng thông | Trang **Quản trị** trong web (CPU, RAM, băng thông MB/giờ) |

## An toàn bảo mật
- Server chỉ nghe ở `127.0.0.1` (`HOST=127.0.0.1`): máy khác trong mạng nội bộ **không** vào thẳng được, chỉ đi qua Cloudflare.
- **Không** mở cổng (port forwarding) trên modem/router — tunnel không cần.
- File `.env` và token tunnel là bí mật; `.env` đã được khoá chỉ Administrators/SYSTEM đọc được.
- Đặt mật khẩu mạnh cho tài khoản Windows, bật **Windows Update** và **BitLocker** (mã hoá ổ đĩa).
- Có thể bật thêm (miễn phí) trong Cloudflare: *Security > Bots > Bot Fight Mode*.
