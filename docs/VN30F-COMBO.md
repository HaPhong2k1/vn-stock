# ⚡ VN30F Combo — chỉ báo LONG/SHORT phái sinh

Kết hợp: **Footprint** (delta, KL mua/bán chủ động) + **Dư mua/dư bán** + **MA10 cắt MA20** + **Sóng thần** (lọc ngược sóng).
Bật trên biểu đồ phái sinh, khung phút: nút **⚡ VN30F Combo** (⚙ để chỉnh).

## Quy tắc (mặc định)
| | LONG | SHORT |
|---|---|---|
| MA | MA10 cắt **lên** MA20 trong 3 nến gần nhất | MA10 cắt **xuống** MA20 |
| Footprint | delta > 0 và KL mua chủ động ≥ 60% KL nến | delta < 0 và KL bán chủ động ≥ 60% |
| Dư mua/bán | dư mua ≥ 60% tổng dư | dư bán ≥ 60% tổng dư |
| Sóng thần | bỏ lệnh nếu sóng đang báo ngược chiều | bỏ lệnh nếu sóng báo ngược chiều |

- **Vào lệnh:** giá mở cửa nến kế tiếp.
- **Dừng lỗ (SL):** dưới đáy (LONG) / trên đỉnh (SHORT) của 10 nến gần nhất ± 0,3 ATR, tối thiểu 0,5 ATR.
- **Chốt lời:** Fibonacci mở rộng 0,618 / 1,0 / 1,618 × biên độ sóng gần nhất (30 nến), tính từ giá vào. Tuỳ chọn "Theo Sóng thần" dùng mục tiêu của sóng nếu cùng chiều.
- **Quản lý lệnh:** chốt ½ ở TP1, dời SL về hoà vốn, chốt ½ còn lại ở TP2. Đóng toàn bộ ở nến cuối phiên (không giữ qua đêm).
- **Phí:** trừ 0,8 điểm/lệnh (phí + thuế + trượt giá khứ hồi).

## Kết quả kiểm định (VN30F1M, 12/2025 → 12/2026, mỗi nến chỉ dùng dữ liệu đến thời điểm đó)
Chọn thông số trên **7 tháng đầu (DÒ)**, kiểm tra trên **5 tháng sau (KT)** chưa dùng khi chọn.

| Khung 5 phút | Lệnh | Thắng | TB điểm/lệnh | Tổng điểm | PF | Sụt tối đa |
|---|---|---|---|---|---|---|
| Chỉ MA cắt (DÒ) | 199 | 47% | +0,54 | +108 | 1,12 | −181 |
| Chỉ MA cắt (KT) | 133 | 46% | −0,28 | −38 | 0,94 | −167 |
| **Combo mặc định (DÒ)** | 128 | 54% | +1,43 | +183 | 1,36 | −72 |
| **Combo mặc định (KT)** | 100 | 48% | +0,42 | +42 | 1,10 | −88 |

- Cả năm (khung 5 phút): 227 lệnh, thắng 51%, +0,98 điểm/lệnh, PF 1,25 (≈ +22 triệu/HĐ sau phí).
- **Khung 15 phút:** không có cấu hình nào có lãi ở giai đoạn DÒ → không khuyên dùng.
- Footprint thêm vào giúp tăng chất lượng; Sóng thần "chặn ngược sóng" giảm sụt giảm; "bắt buộc cùng chiều sóng" làm kết quả xấu đi.

## Giới hạn dữ liệu
- Footprint lịch sử trước khi server thu từng lệnh là **ước lượng** từ nến 1 phút: phần mua = (1 + CLV)/2,
  CLV = ((C − L) − (H − C)) / (H − L). Phần có dữ liệu thật được dùng thay thế tự động.
- **Dư mua/bán không có lịch sử** → kết quả trên chưa gồm điều kiện này. Server ghi dư mua/bán mỗi phút từ bản này;
  kiểm định trên biểu đồ (chọn 10–365 ngày) tự dùng dữ liệu thật khi đủ.
- Lợi thế mỏng (PF ~1,1 ở giai đoạn kiểm tra): dùng khối lượng nhỏ, luyện ở màn Giao dịch giả lập trước. Không phải khuyến nghị đầu tư.
