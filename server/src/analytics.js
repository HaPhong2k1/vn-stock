import { EventEmitter } from 'node:events';
import { sma, ema, rsi, macd, bollinger } from '../../shared/indicators.js';
import { computeSMC, smcLastBarSignals, smcSupport } from '../../shared/smc.js';
import { computeEW } from '../../shared/ewave.js';
import { emaTV } from '../../shared/strategy.js';
import { todayStarted, vnDate, weekStarted } from './daily.js';
import { isTradingActive } from './market-hours.js';

const SIGNAL_DEDUPE_MS = Number(process.env.SIGNAL_DEDUPE_MS || 15 * 60_000);
const r2 = (v) => (v === null || v === undefined || !Number.isFinite(v) ? null : +v.toFixed(2));

/**
 * Tính chỉ báo cho từng mã = nến ngày lịch sử + nến "hôm nay" lấy từ giá realtime.
 * Ví dụ MA20 hôm nay = (19 giá đóng cửa trước + giá khớp hiện tại) / 20.
 * Phát sự kiện 'signal' khi trạng thái chuyển (VD: giá từ dưới MA20 vượt lên trên MA20).
 */
const MIN_MS = 3000, HEAVY_MS = 15_000, BUDGET_MS = 40;

export class Analytics extends EventEmitter {
  constructor(store, daily, log = console) {
    super();
    this.store = store; this.daily = daily; this.log = log;
    this.metrics = new Map();
    this.ewCache = new Map(); // Ahmad PRO: kết quả gần nhất mỗi mã (tính lại ≤ 15 giây/lần)
    this.smcCache = new Map(); // SMC: như trên
    this.lastAt = new Map();  // lần tính gần nhất mỗi mã
    this.stats = { perMin: 0, msPerMin: 0, backlog: 0 }; // hiển thị ở trang Quản trị
    this._n = 0; this._ms = 0;
    setInterval(() => { this.stats = { perMin: this._n, msPerMin: Math.round(this._ms), backlog: this.dirty.size }; this._n = 0; this._ms = 0; }, 60_000).unref();
    this.dirty = new Set();
    this.signals = []; // nhật ký tín hiệu trong ngày
    this.signalDay = vnDate();
    store.on('stock', (st) => this.dirty.add(st.s));
    daily.onUpdate(() => { for (const s of store.stocks.keys()) this.dirty.add(s); });
    setInterval(() => this.flush(), 500);
  }

  flush() {
    if (vnDate() !== this.signalDay) { this.signals = []; this.signalDay = vnDate(); }
    if (!this.dirty.size) return;
    // Mỗi mã tính lại tối đa MIN_MS/lần (giá khớp liên tục không cần tính lại từng lệnh);
    // mỗi lượt tối đa BUDGET_MS để không chặn server (VD lúc nạp lại dữ liệu ngày cho cả 1.500 mã)
    const now = Date.now(), t0 = performance.now(), list = [];
    for (const s of this.dirty) {
      if (now - (this.lastAt.get(s) || 0) < MIN_MS) continue;
      this.dirty.delete(s); this.lastAt.set(s, now);
      this.compute(s); list.push(s);
      if (performance.now() - t0 > BUDGET_MS) break;
    }
    this._n += list.length; this._ms += performance.now() - t0;
    if (list.length) this.emit('batch', list);
  }

  compute(sym) {
    const st = this.store.stocks.get(sym);
    const h = this.daily.bars.get(sym);
    if (!st || !h || h.c.length < 2) return;
    const live = todayStarted() && st.last > 0;
    const closes = live ? [...h.c, st.last] : h.c;
    const vols = live ? [...h.v, st.totVol] : h.v;
    // nến ngày đầy đủ cho SMC (nến hôm nay từ realtime)
    const bars = h.c.map((c, i) => ({ time: h.t[i], open: h.o ? h.o[i] : h.c[i - 1] ?? c, high: h.h[i], low: h.l[i], close: c, volume: h.v[i] }));
    if (live) bars.push({ time: Math.floor(Date.now() / 1000), open: st.open || st.last, high: Math.max(st.high || st.last, st.last), low: Math.min(st.low || st.last, st.last), close: st.last, volume: st.totVol });
    // SMC tính trên 730 nến: tốn nhất => tối đa 15 giây/lần mỗi mã (hoặc khi có nến ngày mới)
    let smcc = this.smcCache.get(sym);
    if (!smcc || Date.now() - smcc.at > HEAVY_MS || smcc.n !== bars.length) {
      const smcR = computeSMC(bars);
      smcc = { at: Date.now(), n: bars.length, v: { ...smcLastBarSignals(smcR), ...smcSupport(smcR, closes[closes.length - 1]) } };
      this.smcCache.set(sym, smcc);
    }
    const smc = smcc.v;
    const ef = emaTV(closes, 10), es = emaTV(closes, 20);
    // --- Khung TUẦN: MA200 tuần = 199 tuần đã đóng + giá hiện tại (tuần đang chạy)
    const wc = h.w?.c || [];
    const wLive = weekStarted() && wc.length > 0;
    const wPrice = st.last || h.c[h.c.length - 1];
    const wCloses = wLive ? [...wc, wPrice] : wc;
    const wn = wCloses.length - 1;
    const wma200 = sma(wCloses, 200);
    const wMa = wn >= 0 ? wma200[wn] : null, wMaPrev = wn > 0 ? wma200[wn - 1] : null;
    // --- Ahmad PRO (Elliott Wave Analyzer Pro) khung Ngày, cài đặt mặc định như biểu đồ; tính lại tối đa 5 giây/lần mỗi mã
    let ewc = this.ewCache.get(sym);
    if (!ewc || Date.now() - ewc.at > HEAVY_MS || ewc.n !== bars.length) {
      const r = computeEW(bars, {}, { d: bars, w: wCloses.map((c) => ({ close: c })) });
      const lo = r.buyBot !== null && r.buyTop !== null ? Math.min(r.buyBot, r.buyTop) : null, hi = lo !== null ? Math.max(r.buyBot, r.buyTop) : null;
      ewc = { at: Date.now(), n: bars.length, v: { ewSig: r.sig, ewRec: r.rec, ewPat: r.pat, ewDir: r.dir, ewConf: r.conf, ewScore: r2(r.score),
        ewBuyLow: r2(lo), ewBuyHigh: r2(hi), ewTarget: r2(r.tgt1), ewStop: r2(r.stp), ewSellLow: r2(r.sellBot), ewSellHigh: r2(r.sellTop) } };
      this.ewCache.set(sym, ewc);
    }
    const n = closes.length - 1;
    const ma10 = sma(closes, 10), ma20 = sma(closes, 20), ma50 = sma(closes, 50), ma200 = sma(closes, 200);
    const e9 = ema(closes, 9), e21 = ema(closes, 21);
    const rs = rsi(closes, 14);
    const md = macd(closes);
    const bb = bollinger(closes, 20, 2);
    const histVol = h.v.slice(-20);
    const avgVol20 = histVol.length ? histVol.reduce((a, b) => a + b, 0) / histVol.length : 0;
    const price = closes[n];
    const prevClose = closes[n - 1];
    const hi52 = Math.max(...h.h.slice(-250), live ? st.high || st.last : 0);
    const lo52 = Math.min(...h.l.slice(-250).filter((x) => x > 0), live && st.low ? st.low : Infinity);

    const m = {
      s: sym, ex: st.ex, price, chgPc: st.chgPc, totVol: st.totVol,
      value: st.ex === 'PS' ? (st.avg * st.totVol * 100_000) / 1e9 : st.avg * st.totVol / 1e6, // tỷ đồng (HĐ VN30F: 100.000đ/điểm)
      ma10: r2(ma10[n]), ma20: r2(ma20[n]), ma50: r2(ma50[n]), ma200: r2(ma200[n]), ema9: r2(e9[n]), ema21: r2(e21[n]),
      rsi14: r2(rs[n]), macd: r2(md.line[n]), macdSig: r2(md.signal[n]), macdHist: r2(md.hist[n]),
      bbUp: r2(bb.upper[n]), bbLow: r2(bb.lower[n]),
      avgVol20: Math.round(avgVol20), volRatio: avgVol20 ? r2(vols[n] / avgVol20) : null,
      hi52: r2(hi52), lo52: r2(lo52 === Infinity ? null : lo52),
      distMa10: ma10[n] ? r2(((price - ma10[n]) / ma10[n]) * 100) : null,
      distMa20: ma20[n] ? r2(((price - ma20[n]) / ma20[n]) * 100) : null,
      live,
      // --- Tín hiệu (theo nến ngày, phiên hiện tại so với phiên trước) ---
      aboveMa10: ma10[n] !== null && price > ma10[n],
      ma10CrossUp: ma10[n] !== null && ma10[n - 1] !== null && prevClose <= ma10[n - 1] && price > ma10[n],
      ma10CrossDown: ma10[n] !== null && ma10[n - 1] !== null && prevClose >= ma10[n - 1] && price < ma10[n],
      aboveMa20: ma20[n] !== null && price > ma20[n],
      ma20CrossUp: ma20[n] !== null && ma20[n - 1] !== null && prevClose <= ma20[n - 1] && price > ma20[n],
      ma20CrossDown: ma20[n] !== null && ma20[n - 1] !== null && prevClose >= ma20[n - 1] && price < ma20[n],
      macdCrossUp: md.hist[n] !== null && md.hist[n - 1] !== null && md.hist[n - 1] <= 0 && md.hist[n] > 0,
      ema9CrossUp: e9[n] !== null && e9[n - 1] !== null && e9[n - 1] <= e21[n - 1] && e9[n] > e21[n],
      ema10: r2(ef[n]), ema20: r2(es[n]),
      wMa200: r2(wMa), weeks: wc.length,
      distWMa200: wMa ? r2(((wCloses[wn] - wMa) / wMa) * 100) : null,
      aboveWMa200: wMa !== null && wCloses[wn] > wMa,
      wMa200CrossUp: wLive && wMa !== null && wMaPrev !== null && wCloses[wn - 1] <= wMaPrev && wCloses[wn] > wMa,
      emaCrossUp: n > 0 && ef[n] > es[n] && ef[n - 1] <= es[n - 1],
      emaCrossDown: n > 0 && ef[n] < es[n] && ef[n - 1] >= es[n - 1],
      ...smc,
      ...ewc.v,
      goldenCross: ma50[n] !== null && ma200[n - 1] !== null && ma50[n - 1] <= ma200[n - 1] && ma50[n] > ma200[n],
      u: Date.now(),
    };
    const prev = this.metrics.get(sym);
    this.metrics.set(sym, m);

    // Tín hiệu realtime: phát khi trạng thái chuyển trong giờ giao dịch
    if (prev && prev.live && m.live && (isTradingActive() || process.env.PROVIDER === 'sim')) {
      if (!prev.aboveMa20 && m.aboveMa20) this.pushSignal('MA20_CROSS_UP', m);
      if (prev.aboveMa20 && !m.aboveMa20) this.pushSignal('MA20_CROSS_DOWN', m);
      if (!prev.macdCrossUp && m.macdCrossUp) this.pushSignal('MACD_CROSS_UP', m);
      if (!prev.emaCrossUp && m.emaCrossUp) this.pushSignal('EMA_CROSS_UP', m);
      if (!prev.aboveWMa200 && m.aboveWMa200) this.pushSignal('WMA200_CROSS_UP', m);
      if (!prev.emaCrossDown && m.emaCrossDown) this.pushSignal('EMA_CROSS_DOWN', m);
      if (!prev.smcBullChoch && m.smcBullChoch) this.pushSignal('SMC_BULL_CHOCH', m);
      if (!prev.smcBearChoch && m.smcBearChoch) this.pushSignal('SMC_BEAR_CHOCH', m);
      if (!prev.smcBullBos && m.smcBullBos) this.pushSignal('SMC_BULL_BOS', m);
    }
    this.emit('metrics', m, prev);
  }

  pushSignal(type, m) {
    // Bỏ tín hiệu trùng (cùng mã, cùng loại) trong 15 phút để tránh nhiễu khi giá dao động quanh MA20
    const key = `${m.s}:${type}`;
    this.lastSig ??= new Map();
    if (Date.now() - (this.lastSig.get(key) || 0) < SIGNAL_DEDUPE_MS) return;
    this.lastSig.set(key, Date.now());
    const sig = { id: `${m.s}-${type}-${Date.now()}`, type, s: m.s, price: m.price, ma20: m.ma20, rsi14: m.rsi14, volRatio: m.volRatio, at: Date.now() };
    this.signals.unshift(sig);
    if (this.signals.length > 500) this.signals.pop();
    this.emit('signal', sig);
  }

  rows() { return [...this.metrics.values()]; }
}
