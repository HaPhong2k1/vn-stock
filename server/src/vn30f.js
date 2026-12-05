import { config } from './config.js';
import { aggregateTF, vfSignals, vfBacktest, VF_DEFAULTS } from '../../shared/vn30fsig.js';
import { computeEW } from '../../shared/ewave.js';

/**
 * Chỉ báo VN30F Combo (footprint + dư mua/bán + MA10/MA20 + Sóng thần) cho biểu đồ & kiểm định.
 * Dữ liệu từng phút:
 *  - Giá/KL: nến 1 phút DNSE (lịch sử ~1 năm) + nến dựng từ lệnh khớp cho phần gần nhất.
 *  - KL mua/bán chủ động: footprint THẬT (lệnh khớp có chiều, lưu trong database) khi có; nếu không có => ước lượng từ nến 1 phút.
 *  - Dư mua/bán: giá trị cuối mỗi phút được server ghi lại (bắt đầu từ khi có tính năng này).
 */
const cache = new Map();
async function dnse1m(sym, days) {
  const key = `${sym}|${days}`, hit = cache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.data;
  const now = Math.floor(Date.now() / 1000);
  const r = await fetch(`${config.historyApi}/derivative?symbol=${sym}&resolution=1&from=${now - days * 86400}&to=${now}`, { signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw Object.assign(new Error(`history HTTP ${r.status}`), { status: 502 });
  const j = await r.json();
  const data = (j.t || []).map((t, i) => ({ time: t, open: j.o[i], high: j.h[i], low: j.l[i], close: j.c[i], volume: j.v[i] }));
  cache.set(key, { at: Date.now(), data });
  if (cache.size > 10) cache.delete(cache.keys().next().value);
  return data;
}

export class Vn30fCombo {
  constructor(store, ticks, candles) { this.store = store; this.ticks = ticks; this.candles = candles; this.memo = new Map(); }

  /** Footprint & dư mua/bán theo phút: hôm nay (bộ nhớ) + các phiên trước (database) */
  async realMinutes(sym, days) {
    const out = new Map();
    const put = (b) => {
      let bid = 0, ask = 0;
      for (const r of (b.rows instanceof Map ? [...b.rows.values()] : b.rows || [])) { bid += r[1]; ask += r[2]; }
      out.set(b.t, { buyVol: ask, sellVol: bid, tb: b.tb, ta: b.ta });
    };
    try { for (const h of await this.ticks.histMinutes(sym, Math.min(days, 60))) for (const b of h.bars) put(b); } catch { /* không có DB */ }
    const e = this.ticks.syms.get(sym);
    if (e) for (const b of e.min.values()) put(b);
    return out;
  }

  async compute(sym, tf, { days = 20, opts = {} } = {}) {
    sym = String(sym || 'VN30F1M').toUpperCase();
    const st = this.store.stocks.get(sym);
    if (!st || st.ex !== 'PS') throw Object.assign(new Error('Chỉ áp dụng cho hợp đồng phái sinh VN30F'), { status: 400 });
    if (![60, 300, 900, 1800, 3600].includes(tf)) throw Object.assign(new Error('Khung không hỗ trợ'), { status: 400 });
    days = Math.max(3, Math.min(365, Math.round(days)));
    const key = JSON.stringify([sym, tf, days, opts]);
    const hit = this.memo.get(key);
    if (hit && Date.now() - hit.at < 10_000) return hit.v;

    const hist = await dnse1m(sym, days);
    const recent = await this.candles.recentMinutes(sym).catch(() => []);
    const byT = new Map(hist.map((b) => [b.time, { ...b }]));
    for (const b of recent) byT.set(b.time, { ...b });
    const real = await this.realMinutes(sym, days);
    let realN = 0, depthN = 0;
    const m1 = [...byT.values()].sort((a, b) => a.time - b.time).map((b) => {
      const r = real.get(b.time);
      if (r && r.buyVol + r.sellVol > 0) { b.buyVol = r.buyVol; b.sellVol = r.sellVol; realN++; }
      if (r?.tb) { b.bidTot = r.tb; b.askTot = r.ta; depthN++; }
      return b;
    });
    const bars = aggregateTF(m1, tf);
    // nến cuối: dư mua/bán realtime
    if (bars.length && st.totBid > 0 && st.totAsk > 0) { bars[bars.length - 1].bidTot = st.totBid; bars[bars.length - 1].askTot = st.totAsk; }
    const o = { ...VF_DEFAULTS, ...opts };
    const { signals, checks } = vfSignals(bars, o);
    const { trades, stats } = vfBacktest(bars, signals, o);
    const v = {
      sym, tf, days, opts: o, checks, stats, wave: bars.length > 50 ? computeEW(bars.slice(-400), { useLeverage: true }).sig : null,
      signals: signals.map((s) => ({ time: s.time, side: s.side, entry: s.entry, sl: s.sl, tps: s.tps, tpFrom: s.tpFrom, wave: s.wave })),
      trades: trades.slice(-300),
      data: { minutes: m1.length, realFootprintMin: realN, depthMin: depthN, from: m1[0]?.time, to: m1[m1.length - 1]?.time },
      live: { bidTot: st.totBid || 0, askTot: st.totAsk || 0, last: st.last },
    };
    this.memo.set(key, { at: Date.now(), v });
    if (this.memo.size > 30) this.memo.delete(this.memo.keys().next().value);
    return v;
  }
}
