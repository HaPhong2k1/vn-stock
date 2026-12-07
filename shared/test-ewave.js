import test from 'node:test';
import assert from 'node:assert/strict';
import { computeEW } from './ewave.js';

// Dựng nến từ chuỗi điểm xoay (nội suy tuyến tính, mỗi đoạn `seg` nến)
function build(points, seg = 15, tail = []) {
  const px = [];
  for (let k = 0; k < points.length - 1; k++) for (let j = 0; j < seg; j++) px.push(points[k] + ((points[k + 1] - points[k]) * j) / seg);
  px.push(points[points.length - 1], ...tail);
  return px.map((p, i) => ({ time: i * 86400, open: p, high: p + 0.05, low: p - 0.05, close: p, volume: 1000 }));
}

test('nhận dạng sóng đẩy 1-2-3-4-5 tăng và tín hiệu chốt lời (SPOT)', () => {
  const bars = build([13, 10, 20, 14, 36, 31, 41], 15, [40.8, 40.6, 40.5, 40.4, 40.3, 40.2, 40.1, 40.0, 39.9, 39.8]);
  const r = computeEW(bars, { mode: 'original' });
  assert.equal(r.pat, 'Impulse (1-2-3-4-5)');
  assert.equal(r.dir, 'Bullish');
  assert.equal(r.conf, 97); // 50 + W2 60% (12) + W3 2.2×W1 (10) + W4 22.7% (12) + W5 = W1 (8) + luân phiên (5)
  assert.equal(r.sig, 'TAKE PROFIT');
  assert.deepEqual(r.labels.filter((l) => /^[1-5]$/.test(l.text)).map((l) => l.text), ['1', '2', '3', '4', '5']);
});

test('chế độ đòn bẩy: sóng đẩy tăng hoàn tất => SHORT với 3 mục tiêu', () => {
  const bars = build([13, 10, 20, 14, 36, 31, 41], 15, [40.8, 40.6, 40.5, 40.4, 40.3, 40.2, 40.1, 40.0, 39.9, 39.8]);
  const r = computeEW(bars, { useLeverage: true, mode: 'original' });
  assert.equal(r.sig, 'SELL (Short)');
  const range = 41.05 - 9.95; // đỉnh sóng 5 - đáy sóng 0 (high/low)
  assert.ok(Math.abs(r.tgt1 - (39.8 - range * 0.382)) < 1e-9);
  assert.ok(r.stp > 41.05);
});

test('zigzag A-B-C giảm => BUY với vùng mua / vùng bán', () => {
  const bars = build([5, 10, 30, 20, 26, 14], 15, [14.3, 14.6, 14.9, 15.2, 15.5, 15.8, 16.1, 16.4, 16.7, 17]);
  const r = computeEW(bars, { mode: 'original' });
  assert.equal(r.type, 2);
  assert.equal(r.dir, 'Bearish');
  assert.equal(r.sig, 'BUY');
  assert.ok(r.buyBot < r.buyTop && r.sellBot < r.sellTop && r.sellBot > r.buyTop);
  assert.ok(r.boxes.some((b) => b.text === 'BUY ZONE') && r.boxes.some((b) => b.text === 'SELL ZONE'));
});

test('huỷ tín hiệu MUA khi giá đã thủng mức dừng lỗ (dừng lỗ ≥ giá vào)', () => {
  // sóng đẩy GIẢM 5 sóng => kỳ vọng hồi => BUY; sau đó giá rơi sâu dưới đáy sóng 5 (chưa đủ 8 nến để xác nhận đáy mới)
  const base = build([30, 41, 31, 36, 14, 20, 10], 15, [10.2, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 11, 11.1, 11.2]);
  const ok = computeEW(base, { mode: 'original' });
  assert.equal(ok.sig, 'BUY'); assert.ok(ok.stp < base[base.length - 1].close); assert.equal(ok.invalid, '');
  const broken = build([30, 41, 31, 36, 14, 20, 10], 15, [10.2, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 11, 9.3, 9.0]);
  for (const lev of [false, true]) {
    const r = computeEW(broken, { useLeverage: lev, mode: 'original' });
    assert.notEqual(r.sig, 'BUY'); assert.notEqual(r.sig, 'BUY (Long)');
    assert.match(r.invalid, /Huỷ tín hiệu MUA/);
    assert.ok(!r.boxes.some((b) => b.text === 'BUY ZONE'));
    // nếu còn tín hiệu khác (VD ACCUMULATE ở chế độ cơ sở) thì dừng lỗ phải nằm DƯỚI giá
    if (r.stp !== null) assert.ok(r.stp < 9.0);
  }
});

test('cải tiến: vùng mua & mục tiêu neo vào đáy sóng, tín hiệu sớm (đáy tạm), không mua đuổi', () => {
  // zigzag A-B-C giảm: 30 -> 20 -> 26 -> 14 rồi bật lên vài phiên (chưa đủ 8 nến để xác nhận đáy theo bản gốc)
  const early = build([5, 10, 30, 20, 26, 14], 15, [14.4, 14.7, 14.9]);
  const orig = computeEW(early, { mode: 'original' });
  const enh = computeEW(early, { mode: 'enhanced' });
  assert.notEqual(orig.sig, 'BUY'); // bản gốc chưa thấy đáy
  assert.ok(enh.provisional && Math.abs(enh.provisional.p - 13.95) < 1e-9, 'đáy tạm tại 13.95');
  assert.equal(enh.type, 2); assert.equal(enh.dir, 'Bearish');
  assert.ok(['BUY', 'WAIT'].includes(enh.sig));
  assert.equal(enh.buyBot, 13.95);                       // vùng mua bắt đầu từ đáy
  assert.ok(enh.stp < 13.95 && enh.stp < enh.buyBot);    // dừng lỗ dưới đáy
  const rng = 30.05 - 13.95;
  assert.ok(Math.abs(enh.tgt1 - (13.95 + 0.618 * rng)) < 1e-9 && Math.abs(enh.tgt2 - 30.05) < 1e-9); // mục tiêu Fibonacci từ đáy
  // giá đã chạy quá mục tiêu 1 => huỷ, không mua đuổi
  const late = build([5, 10, 30, 20, 26, 14], 15, [15, 17, 19, 21, 23, 24.5, 25, 25.5, 26]);
  const r2 = computeEW(late, { mode: 'enhanced' });
  assert.ok(!['BUY', 'WAIT'].includes(r2.sig) || r2.ent < r2.tgt1);
});
