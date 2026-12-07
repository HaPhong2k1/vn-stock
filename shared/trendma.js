// Chỉ báo "Theo xu hướng (MA)" cho phái sinh khung 5 phút:
//   - Xu hướng chung lấy từ khung lớn (4 giờ, Ngày): TĂNG khi giá > MA20 và MA10 > MA20; GIẢM khi ngược lại; còn lại = SIDEWAY.
//   - LONG khi xu hướng TĂNG và giá đóng cửa 5 phút cắt LÊN MA20; thoát khi giá cắt XUỐNG MA10.
//   - SHORT khi xu hướng GIẢM và giá cắt XUỐNG MA20; thoát khi giá cắt LÊN MA10.
//   - Khung lớn không đồng pha / sideway => CHỜ (không vào lệnh).
// Chỉ dùng nến khung lớn ĐÃ ĐÓNG (không nhìn trước). Kèm mô phỏng giao dịch có phí.
import { sma, atr } from './indicators.js';

export const TM_DEFAULTS = {
  trend: 'h4',        // 'both' (4H và Ngày cùng chiều) | 'd1' | 'h4' | 'any' (một trong hai, cái còn lại không ngược) | 'none' (không lọc)
  htfFast: 10, htfSlow: 20,
  entryMa: 20, exitMa: 10,
  align5: true,       // yêu cầu khung 5 phút đồng pha khi vào (LONG: MA10 > MA20)
  slope: 3,           // yêu cầu MA20 khung 5 phút dốc cùng chiều so với `slope` nến trước (0 = bỏ qua)
  exitOnFlip: true,   // thoát khi xu hướng khung lớn không còn cùng chiều
  stopAtr: 2,         // dừng lỗ cứng = giá vào ∓ stopAtr × ATR(14) khung 5 phút (0 = không dùng)
  sessionExit: false, // true: đóng vị thế cuối mỗi phiên; false: giữ qua đêm khi xu hướng còn
  feePts: 0.8,        // phí + thuế + trượt giá khứ hồi (điểm/HĐ)
};

const VN = 7 * 3600;
const vnDay = (t) => Math.floor((t + VN) / 86400);

/** Gộp nến 1 phút theo khung: tf giây (5 phút…), '4H' (2 nến/ngày: phiên sáng 9:00, chiều 13:00) hoặc '1D' */
export function buildTF(m1, tf) {
  const key = tf === '1D' ? (t) => vnDay(t) * 86400 - VN + 2 * 3600
    : tf === '4H' ? (t) => { const d = vnDay(t) * 86400 - VN; return d + (((t + VN) % 86400) < 13 * 3600 ? 9 : 13) * 3600; }
      : (t) => Math.floor(t / tf) * tf;
  const len = tf === '1D' ? 86400 : tf === '4H' ? 4 * 3600 : tf; // để biết khi nào nến đóng (xấp xỉ: 4H/1D đóng khi sang nến kế)
  const out = [];
  for (const b of m1) {
    const t = key(b.time), last = out[out.length - 1];
    if (last && last.time === t) { last.high = Math.max(last.high, b.high); last.low = Math.min(last.low, b.low); last.close = b.close; last.volume += b.volume; last.end = b.time + 60; }
    else out.push({ time: t, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume, end: b.time + 60, len });
  }
  return out;
}

/** Hướng của một khung: +1 tăng, −1 giảm, 0 sideway (theo nến đã đóng gần nhất trước thời điểm t) */
function dirSeries(bars, o) {
  const c = bars.map((b) => b.close), f = sma(c, o.htfFast), s = sma(c, o.htfSlow);
  return bars.map((b, i) => (f[i] === null || s[i] === null ? 0 : c[i] > s[i] && f[i] > s[i] ? 1 : c[i] < s[i] && f[i] < s[i] ? -1 : 0));
}
function lookup(bars, dirs, t) { // nến khung lớn cuối cùng đã đóng tại thời điểm t (bars sắp theo thời gian)
  let lo = 0, hi = bars.length - 1, k = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (bars[m].end <= t) { k = m; lo = m + 1; } else hi = m - 1; }
  // nến cuối của danh sách có thể chưa đóng: chỉ nhận nếu đã có nến sau nó
  if (k === bars.length - 1 && k >= 0 && !bars[k].closed) k--;
  return k < 0 ? 0 : dirs[k];
}

/**
 * Chạy chỉ báo trên nến 5 phút + nến khung lớn. Trả về:
 *  trades (lệnh đã mô phỏng), marks (điểm vào/ra để vẽ), state (trạng thái hiện tại), trendNow
 */
export function tmRun(b5, h4, d1, opts = {}) {
  const o = { ...TM_DEFAULTS, ...opts };
  // đánh dấu nến khung lớn đã đóng: mọi nến trừ nến cuối; nến cuối đóng nếu nến 5 phút cuối đã sang ngày/khung khác
  for (const arr of [h4, d1]) arr.forEach((b, i) => { b.closed = i < arr.length - 1; });
  const dH = dirSeries(h4, o), dD = dirSeries(d1, o);
  const C = b5.map((b) => b.close), mE = sma(C, o.entryMa), mX = sma(C, o.exitMa), at = atr(b5.map((b) => b.high), b5.map((b) => b.low), C, 14);
  const trendAt = (t) => {
    const h = lookup(h4, dH, t), d = lookup(d1, dD, t);
    if (o.trend === 'none') return { dir: 2, h, d }; // 2 = cho phép cả hai chiều
    if (o.trend === 'd1') return { dir: d, h, d };
    if (o.trend === 'h4') return { dir: h, h, d };
    if (o.trend === 'any') return { dir: h === d ? h : h === 0 ? d : d === 0 ? h : 0, h, d };
    return { dir: h === d ? h : 0, h, d };
  };
  const trades = [], marks = [];
  let pos = 0, entry = 0, entryI = -1, stop = 0;
  const close = (i, px, why) => {
    const pts = pos * (px - entry) - o.feePts;
    trades.push({ side: pos, time: b5[entryI].time, entry, exitTime: b5[i].time, exit: px, why, pts, bars: i - entryI });
    marks.push({ time: b5[i].time, type: 'exit', side: pos, price: px, why, pts });
    pos = 0;
  };
  for (let i = Math.max(o.entryMa, 15) + 1; i < b5.length; i++) {
    const b = b5[i], prev = C[i - 1], t = b.time + 300; // nến i đã đóng tại t
    const lastOfDay = i === b5.length - 1 || vnDay(b5[i + 1].time) !== vnDay(b.time);
    // ---- đang có vị thế: kiểm tra dừng lỗ trong nến, rồi tín hiệu thoát ở giá đóng cửa
    if (pos) {
      if (stop && (pos > 0 ? b.low <= stop : b.high >= stop)) { close(i, stop, 'dừng lỗ'); continue; }
      const crossOut = pos > 0 ? prev >= mX[i - 1] && C[i] < mX[i] : prev <= mX[i - 1] && C[i] > mX[i];
      const tr = trendAt(t);
      if (crossOut) close(i, C[i], `cắt ${pos > 0 ? 'xuống' : 'lên'} MA${o.exitMa}`);
      else if (o.exitOnFlip && tr.dir !== 2 && tr.dir !== pos) close(i, C[i], 'xu hướng khung lớn đổi');
      else if (o.sessionExit && lastOfDay) close(i, C[i], 'cuối phiên');
      if (pos) continue;
    }
    if (mE[i] === null || mE[i - 1] === null) continue;
    const up = prev <= mE[i - 1] && C[i] > mE[i], dn = prev >= mE[i - 1] && C[i] < mE[i];
    if (!up && !dn) continue;
    const tr = trendAt(t), side = up ? 1 : -1;
    const slopeBad = o.slope && mE[i - o.slope] != null && side * (mE[i] - mE[i - o.slope]) <= 0;
    if (slopeBad || (o.align5 && !(side > 0 ? mX[i] > mE[i] : mX[i] < mE[i]))) { marks.push({ time: b.time, type: 'wait', side, price: C[i], h: tr.h, d: tr.d }); continue; }
    if (tr.dir !== 2 && tr.dir !== side) { marks.push({ time: b.time, type: 'wait', side, price: C[i], h: tr.h, d: tr.d }); continue; } // ngược xu hướng / sideway => CHỜ
    if (o.sessionExit && lastOfDay) continue;
    pos = side; entry = C[i]; entryI = i; stop = o.stopAtr ? entry - side * o.stopAtr * (at[i] || entry * 0.002) : 0;
    marks.push({ time: b.time, type: 'entry', side, price: entry, stop });
  }
  const tNow = b5.length ? b5[b5.length - 1].time + 300 : 0;
  const trNow = b5.length ? trendAt(tNow) : { dir: 0, h: 0, d: 0 };
  const last = b5.length - 1;
  const state = { pos, entry: pos ? entry : null, entryTime: pos ? b5[entryI].time : null, stop: pos ? stop : null, upnl: pos ? pos * (C[last] - entry) : 0,
    ma20: mE[last], ma10: mX[last], close: C[last], trend: trNow };
  return { trades, marks, state, stats: tmStats(trades) };
}

export function tmStats(trades) {
  const w = trades.filter((t) => t.pts > 0), l = trades.filter((t) => t.pts <= 0);
  const sum = (a) => a.reduce((s, t) => s + t.pts, 0);
  let eq = 0, peak = 0, mdd = 0;
  for (const t of trades) { eq += t.pts; peak = Math.max(peak, eq); mdd = Math.min(mdd, eq - peak); }
  const gw = sum(w), gl = -sum(l);
  return { n: trades.length, long: trades.filter((t) => t.side > 0).length, short: trades.filter((t) => t.side < 0).length,
    winRate: trades.length ? (w.length / trades.length) * 100 : 0, totalPts: sum(trades), avgPts: trades.length ? sum(trades) / trades.length : 0,
    avgWin: w.length ? gw / w.length : 0, avgLoss: l.length ? -gl / l.length : 0, profitFactor: gl ? gw / gl : null, maxDD: mdd,
    avgBars: trades.length ? trades.reduce((s, t) => s + t.bars, 0) / trades.length : 0, vnd: sum(trades) * 100_000 };
}
