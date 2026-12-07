import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTF, tmRun, TM_DEFAULTS } from './trendma.js';

const VN = 7 * 3600;
// Dựng nến 1 phút cho nhiều ngày: phiên 9:00–11:30, 13:00–14:30; giá theo hàm f(phút thứ k)
function minutes(days, f) {
  const out = []; let k = 0;
  for (let d = 0; d < days; d++) {
    const base = (20000 + d) * 86400 - VN;
    for (const [s, e] of [[9 * 60, 11 * 60 + 30], [13 * 60, 14 * 60 + 30]]) for (let m = s; m < e; m++) {
      const p = f(k++); out.push({ time: base + m * 60, open: p, high: p + 0.3, low: p - 0.3, close: p, volume: 100 });
    }
  }
  return out;
}
const run = (m1, o) => tmRun(buildTF(m1, 300), buildTF(m1, '4H'), buildTF(m1, '1D'), o);

test('gộp khung: 4H = 2 nến/ngày (sáng, chiều), 1D = 1 nến/ngày', () => {
  const m1 = minutes(3, (k) => 1000 + k * 0.01);
  assert.equal(buildTF(m1, '4H').length, 6);
  assert.equal(buildTF(m1, '1D').length, 3);
  assert.equal(buildTF(m1, 300).length, 3 * (150 + 90) / 5);
});

test('xu hướng tăng dài hạn: chỉ có lệnh LONG, không SHORT ngược xu hướng', () => {
  // tăng đều + dao động sóng nhỏ 5 phút
  const m1 = minutes(60, (k) => 1000 + k * 0.05 + 6 * Math.sin(k / 25));
  const r = run(m1, { align5: false, slope: 0 });
  assert.ok(r.trades.length > 5, 'có lệnh');
  assert.ok(r.trades.every((t) => t.side > 0), 'chỉ LONG');
  assert.ok(r.marks.some((m) => m.type === 'wait' && m.side < 0), 'tín hiệu bán ngược xu hướng bị chuyển thành CHỜ');
  assert.equal(r.state.trend.h, 1);
});

test('đi ngang: khung lớn sideway => CHỜ, gần như không vào lệnh', () => {
  const m1 = minutes(60, (k) => 1000 + 6 * Math.sin(k / 25));
  const r = run(m1, { trend: 'both' });
  const flat = run(m1, { trend: 'none', align5: false, slope: 0 });
  assert.ok(r.trades.length < flat.trades.length / 3, `${r.trades.length} vs ${flat.trades.length}`);
});

test('phí được trừ, thống kê nhất quán; không nhìn trước nến khung lớn chưa đóng', () => {
  const m1 = minutes(40, (k) => 1000 - k * 0.04 + 5 * Math.sin(k / 20));
  const r = run(m1, { feePts: 1 });
  for (const t of r.trades) assert.ok(Math.abs(t.pts - (t.side * (t.exit - t.entry) - 1)) < 1e-9);
  assert.ok(r.trades.every((t) => t.side < 0));
  assert.equal(r.stats.n, r.trades.length);
  // cắt bỏ dữ liệu tương lai không làm đổi các lệnh đã đóng trước đó
  const cut = m1.slice(0, Math.floor(m1.length * 0.7)), rc = run(cut, { feePts: 1 });
  const end = cut[cut.length - 1].time - 3600;
  const a = r.trades.filter((t) => t.exitTime < end).map((t) => t.time), b = rc.trades.filter((t) => t.exitTime < end).map((t) => t.time);
  assert.deepEqual(b, a);
  assert.equal(TM_DEFAULTS.entryMa, 20); assert.equal(TM_DEFAULTS.exitMa, 10);
});
