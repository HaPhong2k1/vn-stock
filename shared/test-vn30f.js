import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateTF, proxySplit, vfSignals, vfBacktest } from './vn30fsig.js';

const day = Date.UTC(2026, 11, 1, 2, 0) / 1000; // 09:00 giờ VN
// nến 1 phút: giảm 60 phút rồi tăng mạnh, đóng cửa sát đỉnh (mua áp đảo)
function series() {
  const out = []; let p = 1800;
  for (let k = 0; k < 300; k++) {
    const up = k >= 150, step = up ? 0.6 : -0.4;
    const o = p, c = p + step, h = Math.max(o, c) + (up ? 0.05 : 0.3), l = Math.min(o, c) - (up ? 0.3 : 0.05);
    out.push({ time: day + k * 60, open: o, high: h, low: l, close: c, volume: 100, bidTot: up ? 7000 : 3000, askTot: up ? 3000 : 7000 });
    p = c;
  }
  return out;
}

test('ước lượng mua/bán chủ động từ vị trí giá đóng cửa trong nến', () => {
  assert.deepEqual(proxySplit({ open: 1, high: 2, low: 1, close: 2, volume: 100 }), { buyVol: 100, sellVol: 0 });
  assert.deepEqual(proxySplit({ open: 2, high: 2, low: 1, close: 1, volume: 100 }), { buyVol: 0, sellVol: 100 });
  const b = aggregateTF(series(), 300);
  assert.equal(b.length, 60); assert.equal(b[0].volume, 500); assert.equal(b[59].bidTot, 7000);
});

test('LONG khi MA10 cắt lên MA20 + mua áp đảo + dư mua ≥ 60%; kiểm định có phí, chốt từng phần', () => {
  const bars = aggregateTF(series(), 300);
  const { signals, checks } = vfSignals(bars, { wave: 'off', crossWithin: 3 });
  assert.ok(signals.length >= 1);
  const s = signals[0];
  assert.equal(s.side, 1); assert.ok(s.sl < s.entry); assert.ok(s.tps[0] > s.entry && s.tps[1] > s.tps[0]);
  assert.ok(checks.buyPct > 60 && checks.bidPct === 70);
  // dư mua yếu => không có tín hiệu
  const weak = bars.map((b) => ({ ...b, bidTot: 4000, askTot: 6000 }));
  assert.equal(vfSignals(weak, { wave: 'off' }).signals.filter((x) => x.side === 1).length, 0);
  const { trades, stats } = vfBacktest(bars, signals, { exitAt: 'scale', feePts: 0.8 });
  assert.ok(trades.length >= 1); assert.equal(trades[0].side, 1);
  assert.ok(Math.abs(stats.totalPts - trades.reduce((a, t) => a + t.pts, 0)) < 1e-9);
});
