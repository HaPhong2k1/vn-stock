import { config } from './config.js';
import { buildTF, tmRun, tmStats, TM_DEFAULTS } from '../../shared/trendma.js';

/**
 * Chỉ báo "Theo xu hướng MA" cho phái sinh khung 5 phút (xem shared/trendma.js).
 * Dữ liệu: nến 1 phút DNSE (~1 năm) + nến dựng từ lệnh khớp cho phần gần nhất; gộp ra 5 phút / 4 giờ / ngày.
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
  if (cache.size > 6) cache.delete(cache.keys().next().value);
  return data;
}

export const TM_KEYS = Object.keys(TM_DEFAULTS);

export class TrendMa {
  constructor(store, candles) { this.store = store; this.candles = candles; this.memo = new Map(); }

  async compute(sym, { days = 120, opts = {} } = {}) {
    sym = String(sym || 'VN30F1M').toUpperCase();
    const st = this.store.stocks.get(sym);
    if (!st || st.ex !== 'PS') throw Object.assign(new Error('Chỉ áp dụng cho hợp đồng phái sinh VN30F'), { status: 400 });
    days = Math.max(20, Math.min(365, Math.round(days)));
    const key = JSON.stringify([sym, days, opts]);
    const hit = this.memo.get(key);
    if (hit && Date.now() - hit.at < 15_000) return hit.v;
    // luôn lấy thêm 60 ngày để MA20 khung ngày có đủ dữ liệu
    const hist = await dnse1m(sym, Math.min(365, days + 60));
    const recent = await this.candles.recentMinutes(sym).catch(() => []);
    const byT = new Map(hist.map((b) => [b.time, b]));
    for (const b of recent) byT.set(b.time, b);
    const m1 = [...byT.values()].sort((a, b) => a.time - b.time);
    const b5 = buildTF(m1, 300), h4 = buildTF(m1, '4H'), d1 = buildTF(m1, '1D');
    const o = { ...TM_DEFAULTS, ...opts };
    const r = tmRun(b5, h4, d1, o);
    const from = Math.floor(Date.now() / 1000) - days * 86400;
    const trades = r.trades.filter((t) => t.time >= from);
    const v = {
      sym, days, opts: o, state: r.state, stats: tmStats(trades),
      trades: trades.slice(-400), marks: r.marks.filter((m) => m.time >= from).slice(-1500),
      data: { minutes: m1.length, from: m1[0]?.time, to: m1[m1.length - 1]?.time },
    };
    this.memo.set(key, { at: Date.now(), v });
    if (this.memo.size > 20) this.memo.delete(this.memo.keys().next().value);
    return v;
  }
}
