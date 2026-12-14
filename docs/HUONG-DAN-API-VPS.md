# Hướng dẫn kết nối và lấy dữ liệu từ VPS

Tài liệu này giải thích cách web **SSI Hoàn Kiếm** lấy giá chứng khoán từ VPS, và cách bạn tự gọi các API đó (để kiểm tra, viết công cụ riêng, hoặc sửa lỗi khi mất kết nối).

> ⚠️ **Lưu ý quan trọng:** đây là nguồn dữ liệu **công khai, không chính thức** mà bảng giá của VPS (banggia.vps.com.vn) đang dùng. VPS **không cấp tài liệu, không cần đăng ký, không cần API key**, và có thể đổi bất cứ lúc nào mà không báo trước (ví dụ ngày 14/12/2026 VPS nâng socket.io lên v4 khiến web báo "Mất kết nối nguồn"). Chỉ nên dùng cho mục đích cá nhân, đừng gọi dồn dập.

---

## 1. Tổng quan

VPS cung cấp 2 kênh:

| Kênh | Địa chỉ | Dùng để |
|---|---|---|
| **REST** (HTTP GET, trả JSON) | `https://bgapidatafeed.vps.com.vn` | Lấy **ảnh chụp** toàn bộ dữ liệu hiện tại (giá, bước giá, chỉ số, danh sách mã) |
| **Socket realtime** (socket.io **v4**, WebSocket) | `https://bgdatafeed.vps.com.vn` | Nhận **từng thay đổi** ngay khi có lệnh khớp / bảng giá đổi |

Cách làm chuẩn (web đang dùng):

1. Gọi REST để lấy ảnh chụp ban đầu.
2. Mở socket, đăng ký danh sách mã, nhận cập nhật realtime.
3. Mỗi 60 giây gọi lại REST để **đối soát** (bù các tin bị lỡ khi mạng chập chờn).
4. Nếu socket im lặng quá 30 giây trong giờ giao dịch → kết nối lại.

Code tương ứng: `server/src/providers/vps.js`.

---

## 2. Thử nhanh trong 1 phút

### Cách 1 – Trình duyệt
Dán vào thanh địa chỉ:
```
https://bgapidatafeed.vps.com.vn/getliststockdata/FPT,HPG
```
Thấy chuỗi JSON nghĩa là máy bạn gọi được VPS.

### Cách 2 – Script demo có sẵn (REST + realtime)
Mở PowerShell/Terminal trong thư mục `server` của dự án (đã chạy `npm ci` trước đó):

```bash
node scripts/vps-demo.js FPT,HPG,SSI 30
```
(tham số 1 = danh sách mã, tham số 2 = số giây nghe realtime)

Kết quả mẫu:
```
--- REST snapshot ---
FPT   TC 47.6  Trần 50.9  Sàn 44.3  Khớp 47.95  KL 2221700  | Mua 47.9x25400  Bán 47.95x28200
Chỉ số VNINDEX: 1674.87  (14.77 0.89%)

--- Socket realtime (30s) ---
Đã kết nối socket, id = -yGXOkq9dK6HLjaYANTL
[bảng giá] FPT Dư mua: 47.9x18900 | 47.85x99000 | 47.8x115400
[khớp] HPG 19.9 x 1000 (mua chủ động) lúc 11:09:32
```
Nếu thấy `Lỗi kết nối: ...` → xem mục 7.

### Cách 3 – Kiểm tra mạng trên Windows
```bash
Test-NetConnection bgdatafeed.vps.com.vn -Port 443
```
`TcpTestSucceeded : True` là mạng thông.

---

## 3. Các API REST

Tất cả là `GET`, không cần header đặc biệt. Có thể ghép nhiều mã bằng dấu phẩy (web chia mỗi lần **tối đa ~200 mã**).

### 3.1. Danh sách mã theo sàn / rổ
```
GET /getlistckindex/{nhóm}
```
`nhóm` = `hose`, `hnx`, `upcom`, `VN30`, `HNX30`

```json
["ACB","BID","BSR","CTG","FPT", ...]
```

### 3.2. Danh bạ toàn bộ mã (kể cả phái sinh, chứng quyền)
```
GET /getlistallstock
```
```json
[{"stock_code":"41I1GC000","name_vn":"VN30 Index Futures 122026","post_to":"HNX","type":"D"}, ...]
```
`type: "D"` = phái sinh. Dùng để tìm mã hợp đồng tương lai hiện hành (xem 3.5).

### 3.3. Ảnh chụp giá cổ phiếu
```
GET /getliststockdata/FPT,HPG,SSI
```
Mỗi mã 1 object. Các trường hay dùng:

| Trường | Ý nghĩa | Ví dụ |
|---|---|---|
| `sym` | Mã CK | `FPT` |
| `marketId` | Sàn: `STO`=HOSE, `STX`=HNX, `UPX`=UPCOM, `DVX`=Phái sinh | `STO` |
| `r` / `c` / `f` | Giá tham chiếu / trần / sàn (nghìn đồng) | `47.6` / `50.9` / `44.3` |
| `openPrice`, `highPrice`, `lowPrice`, `avePrice` | Mở cửa, cao, thấp, trung bình | |
| `lastPrice` | Giá khớp gần nhất | `47.9` |
| `lastVolume` | KL khớp gần nhất (**đơn vị 10 cp**) | `200` = 2.000 cp |
| `lot` | Tổng KL khớp (**đơn vị 10 cp**) | `221600` = 2.216.000 cp |
| `ot`, `changePc` | Thay đổi (điểm), % thay đổi | `0.30`, `0.63` |
| `g1`, `g2`, `g3` | 3 bước giá **mua** tốt nhất, dạng `"giá\|KL\|màu"` | `"47.9\|2650\|i"` |
| `g4`, `g5`, `g6` | 3 bước giá **bán** tốt nhất | `"47.95\|3270\|i"` |
| `fBVol`, `fSVolume`, `fRoom` | NN mua, NN bán (đơn vị 10 cp), room NN còn lại (cp) | |

> 🔢 **Nhớ nhân 10 với khối lượng cổ phiếu** (`lot`, `lastVolume`, KL trong `g1..g6`, `fBVol`, `fSVolume`). Phái sinh **không** nhân (đơn vị là hợp đồng). Trong code là biến `VOL_MULT=10`.
>
> Giá trong bước giá có thể là chữ `ATO`/`ATC` trong phiên định kỳ.

### 3.4. Chỉ số
```
GET /getlistindexdetail/10,11,02,12,03
```
| Mã | Chỉ số |
|---|---|
| `10` | VNINDEX |
| `11` | VN30 |
| `02` | HNXINDEX |
| `12` | HNX30 |
| `03` | UPCOMINDEX |

Trường chính: `cIndex` (điểm hiện tại), `oIndex` (điểm tham chiếu), `vol`, `value` (triệu đồng), `time`, `status`, và `ot` dạng
`"thay_đổi|%|giá_trị|số_mã_tăng|số_mã_giảm|số_mã_đứng_giá"`, ví dụ `"14.69|0.88%|3468264.562|184|109|51"`.

### 3.5. Phái sinh (VN30F)
```
GET /getpsalldatalsnapshot/41I1GC000,41I1H1000
```
Cùng cấu trúc như 3.3, thêm `oi` (khối lượng mở), `matureDate` (ngày đáo hạn), `g7 = "tổng_dư_mua|tổng_dư_bán|màu"`.

**Mã hợp đồng:** VPS dùng mã KRX như `41I1GC000` chứ không dùng `VN30F1M`. Cách tìm:
lấy `/getlistallstock`, lọc `stock_code` bắt đầu bằng `41I1`, sắp theo tháng đáo hạn trong `name_vn` (`...122026` = tháng 12/2026):
hợp đồng gần nhất = **VN30F1M**, kế tiếp = **VN30F2M**, rồi 2 hợp đồng quý = **VN30F1Q**, **VN30F2Q**.
Web tự làm việc này mỗi 30 phút (hàm `loadDerivatives` trong `vps.js`).

---

## 4. Kết nối socket realtime

### 4.1. Bắt buộc dùng socket.io **v4**
Từ 12/2026 máy chủ VPS chạy socket.io v4. Thư viện client **v2 không kết nối được** (báo `websocket error`), và chế độ `polling` bị từ chối (`xhr post error 400`) → phải dùng **`transports: ['websocket']`**.

```bash
npm install socket.io-client@4
```

### 4.2. Đăng ký mã
Sau khi `connect`, gửi sự kiện `regs` với **chuỗi JSON**:
```js
socket.emit('regs', JSON.stringify({ action: 'join', list: 'FPT,HPG,41I1GC000' }));
```
- Gửi nhiều lần được (mỗi lần ~200 mã).
- **Mỗi lần kết nối lại phải đăng ký lại** (máy chủ không nhớ).

### 4.3. Các sự kiện nhận được
Dữ liệu nằm trong `msg.data` (trừ nhóm `aggregate*`).

| Sự kiện | Nội dung | Trường chính |
|---|---|---|
| `stock` | Cổ phiếu: lệnh khớp (`id: 3220`) và thay đổi thông tin | `sym`, `lastPrice`, `lastVol`, `totalVol`, `side` (`B` mua chủ động / `S` bán chủ động), `hp`, `lp`, `ap`, `time` |
| `board` | Cổ phiếu: thay đổi 3 bước giá **của một phía** | `side` (`B` = dư mua, `S` = dư bán), `g1..g3` = 3 bước giá phía đó |
| `stockps` | Phái sinh: lệnh khớp; ngoài ra có tin `ALGO.VN30` (chỉ số VN30 tính tạm) | như `stock`, KL đơn vị hợp đồng |
| `boardps` | Phái sinh: bước giá; `id: 3310` chứa `BVolume`/`SVolume` (tổng dư mua/bán) | |
| `index` | Chỉ số (mọi chỉ số ngành, không cần đăng ký) | `mc`, `cIndex`, `ot`, `vol`, `value`, `time` |
| `soddlot` | Giao dịch lô lẻ | |
| `spt` | Giao dịch thỏa thuận (trái phiếu, cổ phiếu) | |
| `aggregatemarket`, `aggregateforeignmarket`, `aggregateps`, `aggregatecw` … | Tổng hợp toàn thị trường, khối ngoại, phái sinh, chứng quyền | |
| `connection_status` | `{"rc":1,"rs":"Success"}` khi kết nối thành công | |

> Lưu ý: tin socket **chỉ chứa trường thay đổi**, không đủ cả bộ → phải **gộp vào ảnh chụp REST** đã có, không được thay thế. Khối lượng cổ phiếu vẫn nhân 10.

### 4.4. Ví dụ code tối thiểu (Node.js ≥ 20)
```js
import { io } from 'socket.io-client';

const REST = 'https://bgapidatafeed.vps.com.vn';
const syms = ['FPT', 'HPG'];

// 1) Ảnh chụp ban đầu
const snap = await (await fetch(`${REST}/getliststockdata/${syms.join(',')}`)).json();
const board = Object.fromEntries(snap.map((x) => [x.sym, x]));

// 2) Realtime
const socket = io('https://bgdatafeed.vps.com.vn', {
  transports: ['websocket'],      // bắt buộc
  reconnection: true, reconnectionDelay: 1000, reconnectionDelayMax: 10_000,
});
socket.on('connect', () => socket.emit('regs', JSON.stringify({ action: 'join', list: syms.join(',') })));
socket.on('connect_error', (e) => console.error('VPS lỗi:', e.message));
socket.on('stock', ({ data }) => {
  Object.assign(board[data.sym] ||= {}, data);          // gộp thay đổi
  if (data.id === 3220) console.log(data.sym, data.lastPrice, data.lastVol * 10, data.side);
});
socket.on('board', ({ data }) => Object.assign(board[data.sym] ||= {}, data));
```

---

## 5. Lịch sử giá (nến) – nguồn phụ DNSE

VPS không có API nến tiện dùng, nên web lấy biểu đồ từ DNSE (cũng công khai, không cần key):

```
GET https://services.entrade.com.vn/chart-api/v2/ohlcs/{stock|derivative|index}?symbol=FPT&resolution=1&from=<unix_giây>&to=<unix_giây>
```
- `resolution`: `1`, `5`, `15`, `30`, `1H`, `1D`, `1W`
- Phái sinh dùng `derivative` với mã `VN30F1M`; chỉ số dùng `index` với `VNINDEX`, `VN30`.
- Trả về các mảng song song: `t` (giờ, unix), `o`, `h`, `l`, `c`, `v`.

Web dùng nguồn này cho biểu đồ, và cho cả giá khớp ATO/ATC của lệnh giấy (nến 1 phút lúc 9:00/9:15 và 14:45).

---

## 6. Cấu hình trong dự án

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `PROVIDER` | `vps` | `vps` = dữ liệu thật, `sim` = giả lập ngoài giờ |
| `VOL_MULT` | `10` | Hệ số nhân khối lượng cổ phiếu |
| `RESYNC_MS` | `60000` | Chu kỳ đối soát REST (ms) |
| `STALE_MS` | `30000` | Socket im lặng quá lâu → kết nối lại |
| `FLUSH_MS` | `300` | Chu kỳ gom thay đổi gửi xuống trình duyệt |

Địa chỉ REST/socket nằm trong `server/src/config.js` (mục `vps`).

---

## 7. Xử lý sự cố

| Hiện tượng | Nguyên nhân thường gặp | Cách xử lý |
|---|---|---|
| Thanh trạng thái báo **"Mất kết nối nguồn"** | Server không mở được socket VPS | Xem `deploy\windows\logs\server.log`, tìm dòng `[vps] connect_error ...` |
| Log: `websocket error` | Thư viện socket.io-client cũ (v2) hoặc mạng chặn WebSocket | Cập nhật code (`deploy\windows\update.ps1`); kiểm tra antivirus/tường lửa có chặn `node.exe` |
| Log: `xhr post error 400` | Dùng transport `polling` | Chỉ dùng `transports: ['websocket']` |
| Giá có nhưng nhảy chậm (~1 phút/lần) | Socket hỏng, chỉ còn REST đối soát | Như trên |
| REST trả lỗi / timeout | Mất mạng, DNS, hoặc VPS chặn do gọi quá nhiều | Thử mở link mục 2 trên trình duyệt; giảm tần suất gọi |
| Khối lượng sai lệch 10 lần | Quên nhân `VOL_MULT` (hoặc nhân nhầm cho phái sinh) | Cổ phiếu ×10, phái sinh ×1 |
| Không thấy giá VN30F1M | Dùng mã `VN30F1M` với VPS | Đổi sang mã KRX `41I1…` (mục 3.5) |
| Ngoài giờ giao dịch socket im lặng | Bình thường | Không cần xử lý |

**Khi VPS đổi API lần nữa:** mở https://banggia.vps.com.vn bằng Chrome → F12 → tab **Network** → lọc `WS` (xem socket) hoặc `Fetch/XHR` (xem REST) để thấy địa chỉ và định dạng mới, rồi cập nhật `server/src/providers/vps.js`.
