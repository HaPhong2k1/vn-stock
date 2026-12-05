import { useState } from 'react';

export interface ComboStats { n: number; long: number; short: number; winRate: number; totalPts: number; avgPts: number; avgWin: number; avgLoss: number; profitFactor: number | null; maxDD: number; vnd: number }
export interface ComboTrade { time: number; side: number; entry: number; sl: number; tp: number[]; exit: string; exitTime: number; pts: number; bars: number; tpFrom: string; wave: string | null }
export interface ComboRes {
  sym: string; tf: number; days: number; opts: any; stats: ComboStats; trades: ComboTrade[];
  signals: { time: number; side: number; entry: number; sl: number; tps: number[]; tpFrom: string; wave: string | null }[];
  checks: { maLong: boolean; maShort: boolean; fpLong: boolean; fpShort: boolean; dLong: boolean; dShort: boolean; delta: number; buyPct: number; hasDepth: boolean; bidPct: number | null; ma10: number; ma20: number } | null;
  data: { minutes: number; realFootprintMin: number; depthMin: number; from: number; to: number };
  live: { bidTot: number; askTot: number; last: number };
}

const ok = (v: boolean) => <b className={v ? 'c-up' : 'muted'}>{v ? '✓' : '✗'}</b>;
const sg = (v: number) => (v > 0 ? '+' : '');
const tm = (t: number) => new Date(t * 1000).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' });

/** Bảng điều kiện realtime + kết quả kiểm định của chỉ báo VN30F Combo */
export function ComboPanel({ r, wave, onDays }: { r: ComboRes; wave: string | null; onDays: (d: number) => void }) {
  const [detail, setDetail] = useState(false);
  const [mini, setMini] = useState(() => { try { return localStorage.getItem('vfcMini') === '1'; } catch { return false; } });
  const toggle = () => setMini((v) => { try { localStorage.setItem('vfcMini', v ? '0' : '1'); } catch { /* */ } return !v; });
  const c = r.checks, s = r.stats, o = r.opts;
  if (!c) return null;
  const bidPct = r.live.bidTot && r.live.askTot ? (r.live.bidTot / (r.live.bidTot + r.live.askTot)) * 100 : c.bidPct;
  const dLong = !o.useDepth || bidPct === null || bidPct >= o.depthPct, dShort = !o.useDepth || bidPct === null || 100 - bidPct >= o.depthPct;
  const nL = [c.maLong, c.fpLong, dLong].filter(Boolean).length, nS = [c.maShort, c.fpShort, dShort].filter(Boolean).length;
  const verdict = nL === 3 ? ['LONG — đủ 3/3 điều kiện', 'c-up'] : nS === 3 ? ['SHORT — đủ 3/3 điều kiện', 'c-down'] : nL >= nS ? [`Nghiêng LONG ${nL}/3 — chưa vào lệnh`, 'muted'] : [`Nghiêng SHORT ${nS}/3 — chưa vào lệnh`, 'muted'];
  const last = r.signals[r.signals.length - 1];
  return (
    <div className="combo-panel" onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}>
      <div className="cp-head" onClick={toggle} title={mini ? 'Mở rộng' : 'Thu gọn'}>{mini ? '▸' : '▾'} ⚡ VN30F Combo · {r.tf / 60} phút{mini && <span className={`cp-mini ${verdict[1]}`}> · {verdict[0]}</span>}</div>
      {!mini && <>
      <table className="cp-tab"><thead><tr><th>Điều kiện</th><th>Hiện tại</th><th>L</th><th>S</th></tr></thead><tbody>
        <tr><td>MA{o.maFast} / MA{o.maSlow}</td><td>{c.ma10?.toFixed(1)} {c.ma10 > c.ma20 ? '>' : '<'} {c.ma20?.toFixed(1)}</td><td>{ok(c.maLong)}</td><td>{ok(c.maShort)}</td></tr>
        <tr><td>Footprint (delta · %mua)</td><td className={c.delta > 0 ? 'c-up' : c.delta < 0 ? 'c-down' : ''}>{sg(c.delta)}{Math.round(c.delta).toLocaleString('vi-VN')} · {c.buyPct.toFixed(0)}%</td><td>{ok(c.fpLong)}</td><td>{ok(c.fpShort)}</td></tr>
        <tr><td>Dư mua / dư bán</td><td>{bidPct === null ? 'chưa có' : `${bidPct.toFixed(0)}% / ${(100 - bidPct).toFixed(0)}%`}</td><td>{ok(dLong)}</td><td>{ok(dShort)}</td></tr>
        <tr><td>Sóng thần (lọc)</td><td colSpan={3}>{o.wave === 'off' ? 'tắt' : wave || '—'}</td></tr>
      </tbody></table>
      <div className={`cp-verdict ${verdict[1]}`}>{verdict[0]}</div>
      {last && <div className="cp-last">Tín hiệu gần nhất: <b className={last.side > 0 ? 'c-up' : 'c-down'}>{last.side > 0 ? 'LONG' : 'SHORT'}</b> {tm(last.time)} @ {last.entry.toFixed(1)} · SL {last.sl.toFixed(1)} · TP {last.tps.map((x) => x.toFixed(1)).join(' / ')}</div>}
      <div className="cp-bt">
        <div>Kiểm định <select value={r.days} onChange={(e) => onDays(+e.target.value)}>{[10, 20, 60, 120, 365].map((d) => <option key={d} value={d}>{d} ngày</option>)}</select>
          <button className="link" onClick={() => setDetail((v) => !v)}>{detail ? 'Ẩn lệnh' : 'Xem lệnh'}</button></div>
        <div><b>{s.n}</b> lệnh (L{s.long}/S{s.short}) · thắng <b className={s.winRate >= 50 ? 'c-up' : 'c-ref'}>{s.winRate.toFixed(0)}%</b> · TB <b className={s.avgPts >= 0 ? 'c-up' : 'c-down'}>{sg(s.avgPts)}{s.avgPts.toFixed(2)}</b> đ/lệnh</div>
        <div>Tổng <b className={s.totalPts >= 0 ? 'c-up' : 'c-down'}>{sg(s.totalPts)}{s.totalPts.toFixed(1)} đ</b> ({sg(s.vnd)}{(s.vnd / 1e6).toFixed(1)} tr/HĐ) · PF {s.profitFactor?.toFixed(2) ?? '—'} · sụt tối đa {s.maxDD.toFixed(1)} đ</div>
        <div className="muted">Đã trừ phí {o.feePts} đ/lệnh · footprint thật {r.data.realFootprintMin.toLocaleString('vi-VN')}/{r.data.minutes.toLocaleString('vi-VN')} phút (còn lại ước lượng) · dư mua/bán có {r.data.depthMin.toLocaleString('vi-VN')} phút</div>
      </div>
      {detail && (
        <div className="cp-trades"><table><thead><tr><th>Vào</th><th>Chiều</th><th>Giá</th><th>Thoát</th><th>Điểm</th></tr></thead><tbody>
          {[...r.trades].reverse().slice(0, 100).map((t) => (
            <tr key={t.time}><td>{tm(t.time)}</td><td className={t.side > 0 ? 'c-up' : 'c-down'}>{t.side > 0 ? 'L' : 'S'}</td><td>{t.entry.toFixed(1)}</td><td>{t.exit}</td><td className={t.pts > 0 ? 'c-up' : 'c-down'}>{sg(t.pts)}{t.pts.toFixed(1)}</td></tr>
          ))}</tbody></table></div>
      )}
      </>}
    </div>
  );
}
