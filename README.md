# VN Stock Realtime — Bảng giá chứng khoán Việt Nam

Bảng giá realtime HOSE / HNX / UPCOM (~1.500 mã), chỉ số VN-INDEX, VN30, HNX, HNX30, UPCOM,
biểu đồ nến cập nhật theo từng lệnh khớp, sổ lệnh 3 bước giá, giao dịch khối ngoại, danh mục theo dõi.

## Đưa lên mạng (không cần cài gì)

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/HaPhong2k1/vn-stock)

Bấm nút → đăng nhập Render bằng GitHub → **Apply**. Khoảng 3–5 phút sau sẽ có link dạng `https://vn-stock-xxxx.onrender.com`.
Link hiện tại: **https://vn-stock.onrender.com**

### Cho cảnh báo chạy ổn định 24/7 (miễn phí)
1. **Lưu cảnh báo vào DB:** tạo Postgres miễn phí ở https://neon.tech (đăng nhập GitHub) → copy *connection string*
   → Render > service `vn-stock` > **Environment** > thêm `DATABASE_URL` = chuỗi đó → Save. Bảng được tạo tự động.
2. **Không cho server ngủ:** server tự ping chính nó mỗi 10 phút (dùng `RENDER_EXTERNAL_URL` do Render cấp).
   Dự phòng: tạo monitor HTTP ở https://uptimerobot.com trỏ tới `https://vn-stock.onrender.com/api/health`, chu kỳ 5 phút.
3. Dùng cùng cảnh báo trên nhiều thiết bị: tab 🔔 > **Mã đồng bộ thiết bị**.

## Chạy nhanh

```bash
npm run install:all
npm run build          # build frontend vào web/dist
npm start              # http://localhost:8080 (dữ liệu thật)
npm run start:sim      # chế độ giả lập: lấy snapshot thật rồi sinh lệnh khớp ngẫu nhiên (demo ngoài giờ)
```

Phát triển: `npm run dev:server` + `npm run dev:web` (Vite ở http://localhost:5173, proxy `/api` và `/ws`).

## 🖊 Màn hình biểu đồ kiểu TradingView/Fiant
- Mặc định biểu đồ **chỉ có nến + KL** (không chỉ báo, khung chỉ báo dưới thu gọn) để mở nhanh; bật chỉ báo khi cần.
- **⟲ Đặt lại** (Alt+R): đưa khung nhìn & thang giá về mặc định.
- **ƒx Chỉ báo**: hộp tìm kiếm chỉ báo. Trên giá: MA6/10/20/50/200, EMA 9/21/50/200, Bollinger, VWAP, SuperTrend,
  Parabolic SAR, Ichimoku, Donchian, Keltner, SMC, Footprint, EMA cross. Khung dưới: RSI, MACD, Stochastic, Stoch RSI,
  ADX/DMI, CCI, ATR, Williams %R, OBV, MFI, Delta & CVD. Nút *Khôi phục mặc định*.
- **Thanh công cụ vẽ** (bên trái, chia nhóm, bấm › để mở danh sách, ★ để ghim): ~50 công cụ
  - Đường: xu hướng, tia, kéo dài, đường thông tin, góc, ngang, tia ngang, dọc, chữ thập, mũi tên
  - Kênh: song song, hồi quy tuyến tính (±2σ), Pitchfork Andrews/Schiff
  - Fibonacci & Gann: thoái lui, mở rộng theo xu hướng, kênh, vùng thời gian, quạt, thời gian theo xu hướng, vòng tròn,
    xoắn ốc, cung, cái nêm, Pitchfan, hộp Gann, Gann cố định, Gann vuông, quạt Gann
  - Mô hình: XABCD, ABCD, tam giác, vai-đầu-vai, sóng Elliott 5 sóng / ABC / tam giác
  - Dự báo & đo lường: vị thế Mua/Bán (mục tiêu, dừng lỗ, R:R), đo giá, đo thời gian, đo giá & thời gian
  - Hình học: chữ nhật, tròn, elip, tam giác, đường gấp khúc, bút vẽ, bút dạ quang; Chú thích: văn bản, chú thích có mũi tên,
    nhãn giá, mũi tên tăng/giảm, cờ; Biểu tượng cảm xúc; Phóng to vùng; Tẩy
  - **Chỉnh sửa:** bấm chọn hình → kéo để di chuyển, kéo điểm neo để chỉnh; thanh sửa nổi: màu, độ dày, kiểu nét, tô nền,
    kéo dài trái/phải, nội dung chữ, khoá, nhân bản, xoá. Nhấp đúp vào chữ để sửa. Delete xoá, Ctrl+Z hoàn tác, Esc huỷ.
  - Nam châm (bắt dính OHLC), giữ chế độ vẽ, khoá tất cả, ẩn/hiện, xoá tất cả. Hình vẽ lưu theo mã trên trình duyệt.
- **Kiểu biểu đồ:** Nến, Heikin Ashi, Thanh OHLC, Đường, Vùng. **Chú thích O/H/L/C/KL** theo con trỏ.
- **Thanh dưới:** chọn nhanh 1N · 5N · 1T · 3T · 6T · YTD · 1 năm · Tất cả (tự đổi khung phù hợp), 📷 chụp ảnh PNG, AUTO / LOG.
- **⏪ Replay:** chọn 1 nến, các nến sau bị ẩn; phát 1–10x, tiến/lùi từng nến — luyện giao dịch như TradingView.
- **☰ Bảng phụ** (toàn màn hình): ★ Danh mục realtime · **Khớp lệnh** (Time & Sales, M/B chủ động, nổi bật lệnh lớn) ·
  **Thông tin** (biên độ ngày & ATR, hiệu suất 1T→1N, RSI/Stoch/MA20/EMA200 khung ngày & tuần). API: `GET /api/trades?symbol=FPT&limit=100`.
- Ý tưởng giao diện tham khảo từ tradoor terminal (AGPL-3.0) và TradingView — **không sao chép mã nguồn**, viết lại hoàn toàn.

## 👣 Footprint (Bid x Ask)
Nút **👣 Footprint** trong khung biểu đồ: KL bán/mua chủ động theo từng mức giá, delta, POC, imbalance chéo (300%),
stacked imbalance, unfinished auction, exhaustion, absorption, phân kỳ delta, tab **Delta & CVD**.
- Cổ phiếu: dữ liệu từng lệnh khớp thật (VPS, có chiều chủ động) — khung phút & **Ngày**.
- VN30F1M: khung 1/5/15 phút & **Ngày**. Lệnh khớp phái sinh lấy realtime từ socket VPS (có chiều B/S) ⇒ chính xác;
  chỉ các khoảng mất kết nối mới được ước lượng từ snapshot (tỷ lệ ước lượng hiện trên biểu đồ). Không có lịch sử trước khi server chạy.
- Lịch sử khung ngày được lưu mỗi phiên sau 15:05 (`FP_TOP` mã thanh khoản cao nhất, mặc định 100) — cần `DATABASE_URL`.
- Hướng dẫn thực chiến: [docs/FOOTPRINT.md](docs/FOOTPRINT.md). API: `GET /api/footprint?symbol=VN30F1M&tf=300` (tf: 60/300/900/1800/3600/86400).

## Phái sinh VN30F
Tab **Phái sinh**: VN30F1M, VN30F2M, VN30F1Q, VN30F2Q (tự ánh xạ sang mã HĐ KRX, VD `41I1GB000`, và tự chuyển kỳ hạn khi đáo hạn).
Thẻ VN30F1M trên thanh chỉ số hiển thị giá, KL, OI và basis so với VN30.
Trên biểu đồ phái sinh, góc phải trên có bảng **Tổng dư mua / Tổng dư bán** realtime (socket VPS `boardps`), chênh lệch,
tỷ lệ mua/bán, KL khớp, OI, basis, NN mua/bán (bấm – để thu gọn). Giá theo điểm, KL theo hợp đồng
(giá trị = điểm × 100.000đ). Dữ liệu: socket VPS + snapshot REST 2 giây/lần trong phiên 8:45–14:45 làm dự phòng.

### 🧭 Theo xu hướng MA (phái sinh, khung 5 phút)
Nút **🧭 Theo xu hướng MA** trên biểu đồ VN30F (tự chuyển sang 5 phút, bật MA10/MA20):
- **Xu hướng chung** từ khung lớn đã đóng nến: TĂNG khi giá > MA20 và MA10 > MA20; GIẢM ngược lại; còn lại = sideway.
- **LONG** khi xu hướng TĂNG và giá 5 phút cắt LÊN MA20 (MA10 > MA20 và MA20 dốc lên 3 nến); thoát khi cắt XUỐNG MA10,
  khi xu hướng khung lớn đổi, hoặc chạm dừng lỗ 2×ATR. **SHORT** ngược lại.
- Cắt MA20 nhưng ngược/không rõ xu hướng ⇒ nhãn **CHỜ** (không vào lệnh). Bảng bên trái: xu hướng 4 giờ/Ngày, trạng thái,
  kiểm định (số lệnh, % thắng, PF, sụt tối đa, đã trừ phí 0,8 điểm/lệnh). ⚙ để chọn lọc theo 4 giờ / 4 giờ VÀ Ngày / …
- Kiểm định 1 năm VN30F1M (dò tham số 7 tháng đầu, kiểm tra 5 tháng sau): mặc định 119 lệnh, thắng 35%, PF 1,52, +153 điểm;
  không lọc xu hướng: 1.064 lệnh, thắng 27%, PF 0,98 (lỗ sau phí). Lợi nhuận dồn vào vài tháng có xu hướng mạnh (3 và 7/2026).
- API: `GET /api/vn30f/trendma?symbol=VN30F1M&days=120&opts={...}`. Mã: `shared/trendma.js`, `server/src/trendma.js`.

## Tính năng phân tích

### Bộ lọc cổ phiếu (tab 🔎)
Quét toàn bộ ~1.500 mã, cập nhật 3 giây/lần. Bộ lọc có sẵn (kết hợp được nhiều cái): **Cắt lên MA20 (MUA)**,
cắt xuống MA20, trên MA20, xu hướng tăng (giá > MA20 > MA50 > MA200), RSI < 30 / > 70, KL đột biến ≥ 2× TB20,
MACD cắt lên, EMA9 cắt EMA21, Golden cross, chạm Bollinger dưới, đỉnh 52 tuần. Lọc thêm theo sàn, GTGD, KL TB20.

**Tín hiệu MUA "giá cắt lên MA20"** (nến ngày):
`đóng cửa phiên trước ≤ MA20 phiên trước` **và** `giá khớp hiện tại > MA20 hôm nay`,
với MA20 hôm nay = (19 giá đóng cửa trước + giá khớp hiện tại) / 20. Trong phiên tín hiệu có thể bật/tắt khi giá
dao động quanh MA20; chỉ xác nhận khi đóng cửa.

### Cảnh báo (tab 🔔)
Kiểm tra trên **server** theo từng lệnh khớp (vẫn chạy khi đóng trình duyệt). Loại: giá ≥/≤, % thay đổi, tổng KL,
KL/TB20, RSI ≥/≤, **giá cắt lên MA20**, cắt xuống MA20, MACD cắt lên. Thông báo: toast + thông báo trình duyệt
+ tiếng bíp, và Telegram (đặt `TELEGRAM_BOT_TOKEN` trên server, nhập chat ID khi tạo cảnh báo).
Chống nhiễu: mỗi cảnh báo cách nhau tối thiểu `ALERT_COOLDOWN_MS` (mặc định 15 phút); tín hiệu trùng bị gộp trong `SIGNAL_DEDUPE_MS`.
Cảnh báo gắn với ID ẩn danh của trình duyệt (chưa có đăng nhập).

### Biểu đồ chỉ báo
MA20, MA50, Bollinger(20,2), RSI(14), MACD(12,26,9), mũi tên MUA/BÁN tại các điểm giá đóng cửa cắt MA20; nến cuối và
chỉ báo cập nhật realtime. Nút tạo cảnh báo nhanh ngay trong khung chi tiết mã.

### Sóng thần (Elliott Wave Analyzer Pro)
Nút **🌊 Sóng thần** trên biểu đồ (⚙ để cài đặt; mặc định thuật toán **gốc** như TradingView, có thể chọn bản cải tiến): nhận dạng sóng đẩy 1-2-3-4-5, zigzag/flat A-B-C, tam giác A-B-C-D-E,
diagonal, W-X-Y / W-X-Y-X-Z; vẽ khung vùng điều chỉnh, vùng MUA / BÁN, mục tiêu sóng, Entry, STOP; bảng thông tin
khuyến nghị tổng hợp (sóng + EMA + RSI + MACD + Stoch + ADX + xu hướng khung Tuần/Ngày). Chế độ ⚡ Long/Short cho phái sinh.
> ⚖️ `shared/ewave.js` là bản chuyển từ Pine Script "Elliott Wave Analyzer Pro", giấy phép Mozilla Public License 2.0
> (https://mozilla.org/MPL/2.0/); file chuyển đổi giữ nguyên giấy phép MPL 2.0. Bỏ phần XAUUSD/XAGUSD.

### Smart Money Concepts (LuxAlgo) & EMA cross
- **SMC** (nút ◆ SMC + ⚙ trong khung chi tiết mã): BOS/CHoCH nội bộ & swing, order block (nội bộ/swing, lọc ATR(200),
  tự xoá khi bị phá), EQH/EQL, Fair Value Gap, Strong/Weak High/Low, vùng Premium/Discount, tô màu nến, chế độ Historical/Present.
  Bộ lọc & cảnh báo: *SMC CHoCH tăng/giảm*, *BOS tăng*, *xu hướng swing tăng* (nến ngày).
- **EMA cross BUY/SELL** (EMA10/EMA20, chỉnh được): nhãn BUY/SELL trên biểu đồ, vùng tô giữa 2 EMA và **backtest**
  (vốn, phí, thuế bán, T+2, chế độ chỉ mua hoặc mua & bán khống; khớp giá mở cửa nến kế tiếp). Bộ lọc & cảnh báo EMA10↑EMA20.

> ⚖️ `shared/smc.js` là bản chuyển đổi từ *Smart Money Concepts [LuxAlgo]* © LuxAlgo, giấy phép
> [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/): phải ghi nguồn, **không dùng thương mại**,
> chia sẻ lại theo cùng giấy phép. Nếu muốn kinh doanh web này, cần bỏ/thay thế phần SMC hoặc xin phép LuxAlgo.
> Chiến lược EMA cross được viết lại độc lập theo ý tưởng của che_trader.

Mã nguồn chỉ báo dùng chung server/web: `shared/indicators.js` (kiểm thử: `npm test`).

## Kiến trúc

```
 VPS socket.io (push từng lệnh khớp/sổ lệnh/chỉ số) ──┐
 VPS REST snapshot (đối soát 60s + sau reconnect) ────┼─► MarketStore (server, nguồn sự thật)
 DNSE REST (nến lịch sử, cache 30s) ──────────────────┘        │  seq tăng dần mỗi thay đổi
                                                               ▼
                                         WS hub /ws: gom thay đổi mỗi 100ms, chỉ gửi mã client đăng ký
                                                               ▼
                         React: kho dữ liệu ngoài React, mỗi dòng tự subscribe mã của mình,
                         bảng ảo hoá, nháy màu khi đổi, nến cuối cập nhật realtime
```

### Các cơ chế đảm bảo độ chính xác
| Rủi ro | Cách xử lý |
|---|---|
| Mất message khi rớt kết nối nguồn | Sau mỗi lần (re)connect tự tải lại toàn bộ snapshot REST |
| Lệch dần do message lỗi/thiếu | Đối soát snapshot định kỳ (`RESYNC_MS`, mặc định 60s) trong giờ giao dịch |
| Snapshot cũ ghi đè dữ liệu socket mới | Bỏ snapshot nếu tổng KL nhỏ hơn dữ liệu hiện có |
| Socket "treo" (còn kết nối nhưng không có dữ liệu) | Watchdog: im lặng > `STALE_MS` (30s) trong giờ GD → kết nối lại |
| Đảo thứ tự gói tin tới client | Mỗi bản ghi có `seq`; client bỏ bản có seq cũ |
| Client rớt mạng | Tự reconnect (backoff) → đăng ký lại → nhận snapshot mới |
| Nghẽn client chậm | Gom theo lô, chỉ trạng thái mới nhất; bỏ gửi khi buffer > 4MB (client sẽ nhận lại ở lô sau) |
| +/- và % không khớp giá | Server tự tính lại từ giá khớp và tham chiếu |

### Biến môi trường (server)
| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `PORT` | 8080 | Cổng HTTP/WS |
| `PROVIDER` | `vps` | `vps` (thật) hoặc `sim` (giả lập) |
| `FLUSH_MS` | 100 | Chu kỳ đẩy dữ liệu xuống trình duyệt |
| `RESYNC_MS` | 60000 | Chu kỳ đối soát snapshot |
| `STALE_MS` | 30000 | Ngưỡng coi feed bị treo |
| `VOL_MULT` | 10 | VPS trả KL theo lô 10 CP |
| `ALERT_COOLDOWN_MS` | 900000 | Khoảng cách tối thiểu giữa 2 lần báo của 1 cảnh báo |
| `SIGNAL_DEDUPE_MS` | 900000 | Gộp tín hiệu trùng mã/loại |
| `TELEGRAM_BOT_TOKEN` | — | Bật gửi cảnh báo qua Telegram |
| `DATABASE_URL` | — | Postgres để lưu cảnh báo bền vững (không có => file `server/data/alerts.json`) |
| `KEEPALIVE` | bật | `0` để tắt tự ping chống ngủ trên Render |

### API
- `GET /api/health` – trạng thái feed, số mã, phiên
- `GET /api/groups` – danh sách mã theo nhóm
- `GET /api/stock/:sym` – snapshot 1 mã
- `GET /api/indices` – các chỉ số
- `GET /api/history?symbol=FPT&resolution=1D&from=&to=` – nến (1, 5, 15, 30, 1H, 1D, 1W)
- `GET /api/screener` – chỉ báo + tín hiệu của toàn thị trường
- `GET /api/signals` – nhật ký tín hiệu trong ngày
- `GET/POST /api/alerts`, `PATCH/DELETE /api/alerts/:id`, `GET /api/alerts/history` (header `x-client-id`)
- `WS /ws` – gửi `{"op":"sub","syms":["FPT","VNM"]}`; nhận `hello`, `snap`, `q` (thay đổi), `ix` (chỉ số), `status`, `pong`

## ⚠️ Lưu ý pháp lý về nguồn dữ liệu
Các endpoint VPS/DNSE dùng ở đây là API công khai **không chính thức** — phù hợp học tập/cá nhân, có thể đổi
định dạng hoặc chặn bất cứ lúc nào. Muốn chạy thương mại phải dùng nguồn có giấy phép:
SSI FastConnect Data, DNSE Market Data (MQTT), hoặc mua dữ liệu trực tiếp từ HOSE/HNX (qua đơn vị phân phối).
Kiến trúc provider tách riêng (`server/src/providers/`) để thay nguồn mà không sửa phần còn lại.

## Đăng nhập & quản trị người dùng
- Mọi dữ liệu (API, giá realtime) yêu cầu đăng nhập. Tài khoản & phiên lưu trong database (Neon) => không mất khi deploy.
- **Tài khoản quản trị đầu tiên**: đặt biến môi trường `ADMIN_PASSWORD` (và tuỳ chọn `ADMIN_USER`, mặc định `admin`) trên Render,
  hoặc để trống — người đầu tiên mở web sẽ thấy màn "Tạo tài khoản quản trị".
- Người dùng tự **Đăng ký** (bắt buộc số điện thoại Việt Nam hợp lệ, không trùng) ở màn đăng nhập → chờ quản trị viên **Duyệt** (đặt `AUTH_AUTO_APPROVE=1` để tự duyệt).
- Trang **👥 Quản trị**: số người đang online / số tab, ai dùng trong 24h, duyệt / khoá / mở / xoá, đổi vai trò, đặt lại mật khẩu,
  đăng xuất từ xa, và tình trạng server (CPU, độ trễ xử lý, RAM, số yêu cầu/phút).
- Cảnh báo giá gắn với tài khoản (đăng nhập ở thiết bị nào cũng thấy).

## Giao dịch giả lập (menu 💹)
- Mỗi tài khoản có vốn ảo mặc định **1 tỷ đồng** (chọn 100 triệu – 10 tỷ, bấm "Làm lại" để bắt đầu lại). Không dùng tiền thật.
- **Cơ sở**: lệnh LO / MP, lô 100, bước giá theo sàn, biên Trần/Sàn, phí 0,15% mỗi chiều + thuế bán 0,1%, cổ phiếu về T+2.
- **Phái sinh VN30F**: Long/Short, 1 điểm = 100.000đ, ký quỹ 17%, phí 20.000đ/HĐ/chiều + thuế; đóng vị thế bằng lệnh ngược chiều.
- **Loại lệnh theo sàn:** HOSE LO/ATO/ATC/MP · HNX LO/ATC/MOK/MAK/MTL · UPCOM LO · Phái sinh LO/ATO/ATC/MOK/MAK/MTL.
  **Lệnh điều kiện:** Dừng (Stop, kích hoạt LO hoặc lệnh thị trường), Chốt lời/Cắt lỗ (OCO), Trailing stop (điểm hoặc %); GTD hiệu lực tới 30 ngày.
- Khớp theo giá thị trường realtime trong giờ giao dịch; ATO khớp giá mở cửa, ATC khớp giá đóng cửa; lệnh chưa khớp hết hiệu lực cuối ngày (trừ GTD).
- **Cấp lại vốn** (làm lại tài khoản): người dùng gửi yêu cầu → quản trị viên duyệt ở trang 👥 Quản trị.
- Màn hình: tổng quan tài sản (NAV, lãi/lỗ, sức mua, ký quỹ), phiếu lệnh có bảng giá 3 bước, danh mục, vị thế PS, sổ lệnh (huỷ lệnh),
  lịch sử khớp, **biến động số dư**, **hiệu quả** (đường NAV, tỷ lệ thắng, lãi/lỗ TB, MDD) và **xếp hạng** người chơi.
- Dữ liệu lưu trong database (bảng `paper_accounts`). Biến `PAPER_ALWAYS_OPEN=1` chỉ dùng để thử nghiệm ngoài giờ.

## Watchlist & nhóm ngành (Bảng giá)
- **★ Danh mục ▾**: tạo nhiều danh mục, đổi tên, xoá; ô "＋ Thêm mã" nhập nhiều mã cùng lúc; nút ★ trên từng dòng thêm/bớt mã. Lưu theo tài khoản (mọi thiết bị).
- **🏭 Ngành ▾**: 19 nhóm ngành có sẵn (Ngân hàng, Chứng khoán, Bất động sản, Thép, Dầu khí…), nút ⧉ sao chép thành danh mục riêng để tự chỉnh.
