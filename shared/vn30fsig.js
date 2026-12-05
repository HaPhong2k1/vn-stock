// Chỉ báo "VN30F Combo": tín hiệu LONG/SHORT phái sinh kết hợp
//   (1) Footprint: delta & tỷ lệ khối lượng mua/bán chủ động trong nến,
//   (2) Dư mua / dư bán (tổng KL đặt mua / đặt bán trên sổ lệnh),
//   (3) MA10 cắt MA20,
//   (4) (tuỳ chọn) Sóng thần — lọc ngược xu hướng sóng, mục tiêu theo sóng.
// Kèm bộ mô phỏng giao dịch (backtest) có phí, dừng lỗ, chốt lời Fibonacci, đóng vị thế cuối phiên.
import { sma, atr } from './indicators.js';
import { computeEW } from './ewave.js';

export const VF_DEFAULTS = {
  maFast: 10, maSlow: 20,
  crossWithin: 3,      // MA10 cắt MA20 trong N nến gần nhất (tính cả nến hiện tại)
  useFootprint: true,  // điều kiện footprint
  domPct: 60,          // khối lượng chủ động cùng chiều ≥ domPct% tổng KL nến (VD mua ≥ 55% => mua áp đảo)
  useDepth: true,      // điều kiện dư mua/bán (bỏ qua nếu nến không có dữ liệu sổ lệnh)
  depthPct: 60,        // LONG: dư mua ≥ 60% tổng dư; SHORT: dư bán ≥ 60%
  wave: 'block',       // Sóng thần: 'off' | 'block' (chặn lệnh ngược tín hiệu sóng) | 'confirm' (bắt buộc sóng cùng chiều)
  slMode: 'swing',     // 'swing': dưới đáy/trên đỉnh N nến gần nhất ± slAtr×ATR ; 'atr': entry ∓ slAtrOnly×ATR
  swingBars: 10, slAtr: 0.3, slAtrOnly: 1.5,
  tpMode: 'fib',       // 'fib': Fibonacci mở rộng của sóng gần nhất ; 'wave': mục tiêu của Sóng thần (nếu có), nếu không thì fib
  fibLegBars: 30,      // độ dài tìm sóng gần nhất để tính Fibonacci
  fib: [0.618, 1.0, 1.618],
  exitAt: 'scale',       // 'tp1' | 'tp2' | 'scale' (1/2 ở TP1, dời SL về hoà vốn, 1/2 ở TP2)
  sessionExit: true,   // đóng vị thế ở nến cuối mỗi phiên (không giữ qua đêm)
  htf: false,          // chỉ vào lệnh cùng chiều xu hướng khung lớn hơn
  feePts: 0.8,         // phí + thuế + trượt giá khứ hồi (điểm/HĐ) ≈ 2 × (20.000đ phí + ~15.000đ thuế) + trượt 0,1
};

const vnDay = (t) => Math.floor((t + 7 * 3600) / 86400);

/**
 * Footprint ước lượng từ nến nhỏ hơn (khi không có dữ liệu từng lệnh): phần KL mua = (1 + CLV)/2 với
 * CLV = ((C−L) − (H−C)) / (H−L) — vị trí giá đóng cửa trong biên độ nến (đóng ở đỉnh => gần như toàn bộ là mua chủ động).
 */
export function proxySplit(bar) {
  const r = bar.high - bar.low;
  const clv = r > 0 ? ((bar.close - bar.low) - (bar.high - bar.close)) / r : Math.sign(bar.close - bar.open);
  const buy = bar.volume * (1 + clv) / 2;
  return { buyVol: buy, sellVol: bar.volume - buy };
}

/** Gộp nến 1 phút thành khung tf (giây); cộng dồn KL mua/bán (thật nếu có, không thì ước lượng) và giữ dư mua/bán cuối khung */
export function aggregateTF(m1, tf) {
  const out = [];
  for (const b of m1) {
    const t = Math.floor(b.time / tf) * tf;
    const sp = b.buyVol !== undefined ? { buyVol: b.buyVol, sellVol: b.sellVol } : proxySplit(b);
    const last = out[out.length - 1];
    if (last && last.time === t) {
      last.high = Math.max(last.high, b.high); last.low = Math.min(last.low, b.low); last.close = b.close; last.volume += b.volume;
      last.buyVol += sp.buyVol; last.sellVol += sp.sellVol;
      if (b.bidTot !== undefined) { last.bidTot = b.bidTot; last.askTot = b.askTot; }
    } else out.push({ time: t, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume, buyVol: sp.buyVol, sellVol: sp.sellVol, bidTot: b.bidTot, askTot: b.askTot });
  }
  return out;
}

/**
 * Tín hiệu cho từng nến. bars: {time, open, high, low, close, volume, buyVol, sellVol, bidTot?, askTot?}
 * Trả về { signals: [{i, side, entry, sl, tps, reasons, wave}], checks: điều kiện ở nến cuối (để hiển thị checklist) }
 */
export function vfSignals(bars, opts = {}, { waveEvery = 1, htfWave = null } = {}) {
  const o = { ...VF_DEFAULTS, ...opts };
  const n = bars.length;
  const C = bars.map((b) => b.close), H = bars.map((b) => b.high), L = bars.map((b) => b.low);
  const fast = sma(C, o.maFast), slow = sma(C, o.maSlow), at = atr(H, L, C, 14);
  const signals = [];
  let ew = null, ewAt = -1;
  const waveAt = (i) => {
    if (o.wave === 'off' && o.tpMode !== 'wave') return null;
    if (ew && i - ewAt < waveEvery) return ew;
    ew = computeEW(bars.slice(Math.max(0, i - 400), i + 1), { useLeverage: true }); ewAt = i;
    return ew;
  };
  const evalBar = (i) => {
    const r = {};
    const crossUp = (k) => fast[k] !== null && slow[k] !== null && fast[k - 1] !== null && slow[k - 1] !== null && fast[k - 1] <= slow[k - 1] && fast[k] > slow[k];
    const crossDn = (k) => fast[k] !== null && slow[k] !== null && fast[k - 1] !== null && slow[k - 1] !== null && fast[k - 1] >= slow[k - 1] && fast[k] < slow[k];
    let up = -1, dn = -1;
    for (let k = i; k > Math.max(0, i - o.crossWithin); k--) { if (up < 0 && crossUp(k)) up = k; if (dn < 0 && crossDn(k)) dn = k; }
    r.maLong = up >= 0 && fast[i] > slow[i]; r.maShort = dn >= 0 && fast[i] < slow[i];
    const b = bars[i], tot = (b.buyVol || 0) + (b.sellVol || 0);
    r.delta = (b.buyVol || 0) - (b.sellVol || 0); r.buyPct = tot ? (b.buyVol / tot) * 100 : 50;
    r.fpLong = !o.useFootprint || (r.delta > 0 && r.buyPct >= o.domPct);
    r.fpShort = !o.useFootprint || (r.delta < 0 && 100 - r.buyPct >= o.domPct);
    const dt = (b.bidTot || 0) + (b.askTot || 0);
    r.hasDepth = dt > 0; r.bidPct = dt ? (b.bidTot / dt) * 100 : null;
    r.dLong = !o.useDepth || !r.hasDepth || r.bidPct >= o.depthPct;
    r.dShort = !o.useDepth || !r.hasDepth || 100 - r.bidPct >= o.depthPct;
    return r;
  };
  let lastSigBar = -99;
  for (let i = Math.max(o.maSlow + 2, 30); i < n; i++) {
    const r = evalBar(i);
    let side = 0;
    if (r.maLong && r.fpLong && r.dLong) side = 1;
    else if (r.maShort && r.fpShort && r.dShort) side = -1;
    if (!side || i - lastSigBar < o.crossWithin) continue;
    // Sóng thần
    const w = waveAt(i);
    const wDir = !w ? 0 : ['BUY', 'BUY (Long)', 'WAIT'].includes(w.sig) ? 1 : ['SELL (Short)', 'WAIT_SHORT', 'TAKE PROFIT'].includes(w.sig) ? -1 : 0;
    if (o.wave === 'block' && wDir === -side) continue;
    if (o.wave === 'confirm' && wDir !== side) continue;
    const htfDir = htfWave ? htfWave(bars[i].time) : 0;
    if (htfWave && o.htf && htfDir !== side) continue; // lọc theo xu hướng khung lớn (VD MA10/MA20 khung 15 phút)
    // dừng lỗ & chốt lời
    const entry = bars[i].close, a = at[i] || entry * 0.002;
    let sl;
    if (o.slMode === 'swing') {
      const lo = Math.min(...L.slice(Math.max(0, i - o.swingBars + 1), i + 1)), hi = Math.max(...H.slice(Math.max(0, i - o.swingBars + 1), i + 1));
      sl = side > 0 ? lo - o.slAtr * a : hi + o.slAtr * a;
      if (Math.abs(entry - sl) < 0.5 * a) sl = entry - side * 0.5 * a; // tối thiểu 0,5 ATR
    } else sl = entry - side * o.slAtrOnly * a;
    // sóng gần nhất: biên độ đỉnh–đáy trong fibLegBars nến => mục tiêu mở rộng Fibonacci từ giá vào
    const seg = Math.max(0, i - o.fibLegBars + 1);
    const leg = Math.max(...H.slice(seg, i + 1)) - Math.min(...L.slice(seg, i + 1));
    let tps = o.fib.map((f) => entry + side * f * leg), tpFrom = 'fib';
    if (o.tpMode === 'wave' && w && wDir === side && w.tgt1 && w.tgt2 && side * (w.tgt1 - entry) > 0) { tps = [w.tgt1, w.tgt2, w.tgt3 ?? w.tgt2]; tpFrom = 'wave'; }
    signals.push({ i, time: bars[i].time, side, entry, sl, tps, tpFrom, wave: w ? w.sig : null, reasons: r });
    lastSigBar = i;
  }
  return { signals, checks: n ? { ...evalBar(n - 1), ma10: fast[n - 1], ma20: slow[n - 1], atr: at[n - 1] } : null, ma: { fast, slow } };
}

/** Mô phỏng: vào lệnh ở giá mở nến kế tiếp; SL/TP kiểm tra trong nến (cùng nến chạm cả hai => tính SL trước, thận trọng) */
export function vfBacktest(bars, signals, opts = {}) {
  const o = { ...VF_DEFAULTS, ...opts };
  const trades = [];
  let busyUntil = -1;
  for (const s of signals) {
    const i0 = s.i + 1;
    if (i0 >= bars.length || i0 <= busyUntil) continue;
    if (o.sessionExit && vnDay(bars[i0].time) !== vnDay(bars[s.i].time)) continue; // tín hiệu ở nến cuối phiên
    const side = s.side, entry = bars[i0].open;
    const shift = entry - s.entry; // giữ khoảng cách SL/TP theo giá vào thực tế
    const sl0 = s.sl + shift, tp = s.tps.map((x) => x + shift);
    if (side * (entry - sl0) <= 0) continue;
    let sl = sl0, qty = 1, pnl = 0, exit = null, k = i0, half = false;
    for (; k < bars.length; k++) {
      const b = bars[k];
      const lastOfDay = k === bars.length - 1 || vnDay(bars[k + 1].time) !== vnDay(b.time);
      const hitSL = side > 0 ? b.low <= sl : b.high >= sl;
      const t1 = side > 0 ? b.high >= tp[0] : b.low <= tp[0], t2 = side > 0 ? b.high >= tp[1] : b.low <= tp[1];
      if (hitSL) { pnl += qty * side * (sl - entry); exit = half ? 'hoà vốn' : 'cắt lỗ'; break; }
      if (o.exitAt === 'tp1' && t1) { pnl += side * (tp[0] - entry); exit = 'TP1'; break; }
      if (o.exitAt === 'tp2' && t2) { pnl += side * (tp[1] - entry); exit = 'TP2'; break; }
      if (o.exitAt === 'scale') {
        if (!half && t1) { pnl += 0.5 * side * (tp[0] - entry); qty = 0.5; half = true; sl = entry; }
        if (half && t2) { pnl += 0.5 * side * (tp[1] - entry); exit = 'TP1+TP2'; break; }
      }
      if (o.sessionExit && lastOfDay) { pnl += qty * side * (b.close - entry); exit = half ? 'TP1+cuối phiên' : 'cuối phiên'; break; }
    }
    if (!exit) { pnl += qty * side * (bars[bars.length - 1].close - entry); exit = 'mở'; k = bars.length - 1; }
    pnl -= o.feePts;
    trades.push({ time: bars[i0].time, side, entry, sl: sl0, tp, exit, exitTime: bars[k].time, pts: pnl, bars: k - i0 + 1, tpFrom: s.tpFrom, wave: s.wave });
    busyUntil = k;
  }
  return { trades, stats: vfStats(trades) };
}

export function vfStats(trades) {
  const w = trades.filter((t) => t.pts > 0), l = trades.filter((t) => t.pts <= 0);
  const sum = (a) => a.reduce((s, t) => s + t.pts, 0);
  let eq = 0, peak = 0, mdd = 0;
  for (const t of trades) { eq += t.pts; peak = Math.max(peak, eq); mdd = Math.min(mdd, eq - peak); }
  const gw = sum(w), gl = -sum(l);
  return { n: trades.length, long: trades.filter((t) => t.side > 0).length, short: trades.filter((t) => t.side < 0).length,
    winRate: trades.length ? (w.length / trades.length) * 100 : 0, totalPts: sum(trades), avgPts: trades.length ? sum(trades) / trades.length : 0,
    avgWin: w.length ? gw / w.length : 0, avgLoss: l.length ? -gl / l.length : 0, profitFactor: gl ? gw / gl : null, maxDD: mdd,
    vnd: sum(trades) * 100_000 };
}
