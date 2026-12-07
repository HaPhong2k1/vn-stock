import { useState } from 'react';
import type { TmOptions, TmStats, TmTrade, TmMark, TmState } from '../../../shared/trendma.js';

export interface TrendRes { sym: string; days: number; opts: TmOptions; state: TmState; stats: TmStats; trades: TmTrade[]; marks: TmMark[]; data: { minutes: number; from: number; to: number } }

const sg = (v: number) => (v > 0 ? '+' : '');
const tm = (t: number) => new Date(t * 1000).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' });
const dirTxt = (d: number) => (d > 0 ? <b className="c-up">▲ Tăng</b> : d < 0 ? <b className="c-down">▼ Giảm</b> : <b className="c-ref">↔ Sideway</b>);
export const TREND_LABEL: Record<TmOptions['trend'], string> = {
  h4: 'Theo 4 giờ (khuyên dùng)', both: '4 giờ VÀ Ngày cùng chiều (chặt)', any: '4 giờ hoặc Ngày, khung kia không ngược', d1: 'Theo Ngày', none: 'Không lọc (để so sánh)',
};

/** Bảng trạng thái + kiểm định của chỉ báo "Theo xu hướng MA" (phái sinh khung 5 phút) */
export function TrendPanel({ r, onDays }: { r: TrendRes; onDays: (d: number) => void }) {
  const [detail, setDetail] = useState(false);
  const [mini, setMini] = useState(() => { try { return localStorage.getItem('tmMini') === '1'; } catch { return false; } });
  const toggle = () => setMini((v) => { try { localStorage.setItem('tmMini', v ? '0' : '1'); } catch { /* */ } return !v; });
  const s = r.stats, o = r.opts, st = r.state, tr = st.trend;
  const verdict: [string, string] = st.pos > 0 ? [`ĐANG LONG từ ${st.entry?.toFixed(1)} (${sg(st.upnl)}${st.upnl.toFixed(1)} đ)`, 'c-up']
    : st.pos < 0 ? [`ĐANG SHORT từ ${st.entry?.toFixed(1)} (${sg(st.upnl)}${st.upnl.toFixed(1)} đ)`, 'c-down']
      : tr.dir > 0 ? ['CHỜ MUA: đợi giá cắt LÊN MA20', 'c-up'] : tr.dir < 0 ? ['CHỜ BÁN: đợi giá cắt XUỐNG MA20', 'c-down']
        : ['CHỜ — khung lớn không đồng pha / sideway, đứng ngoài', 'c-ref'];
  const lastEntry = [...r.marks].reverse().find((m) => m.type === 'entry');
  return (
    <div className="combo-panel" onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}>
      <div className="cp-head tm-head" onClick={toggle} title={mini ? 'Mở rộng' : 'Thu gọn'}>{mini ? '▸' : '▾'} 🧭 Theo xu hướng MA · 5 phút{mini && <span className={`cp-mini ${verdict[1]}`}> · {verdict[0]}</span>}</div>
      {!mini && <>
        <table className="cp-tab"><tbody>
          <tr><td>Xu hướng 4 giờ</td><td>{dirTxt(tr.h)}</td></tr>
          <tr><td>Xu hướng Ngày</td><td>{dirTxt(tr.d)}</td></tr>
          <tr><td>Lọc theo</td><td>{TREND_LABEL[o.trend]}</td></tr>
          <tr><td>5 phút: giá · MA10 · MA20</td><td>{st.close?.toFixed(1)} · {st.ma10?.toFixed(1)} · {st.ma20?.toFixed(1)}</td></tr>
          {st.pos !== 0 && st.stop ? <tr><td>Dừng lỗ</td><td>{st.stop.toFixed(1)}</td></tr> : null}
        </tbody></table>
        <div className={`cp-verdict ${verdict[1]}`}>{verdict[0]}</div>
        {lastEntry && <div className="cp-last">Lệnh gần nhất: <b className={lastEntry.side > 0 ? 'c-up' : 'c-down'}>{lastEntry.side > 0 ? 'LONG' : 'SHORT'}</b> {tm(lastEntry.time)} @ {lastEntry.price.toFixed(1)}</div>}
        <div className="cp-bt">
          <div>Kiểm định <select value={r.days} onChange={(e) => onDays(+e.target.value)}>{[30, 60, 120, 250, 365].map((d) => <option key={d} value={d}>{d} ngày</option>)}</select>
            <button className="link" onClick={() => setDetail((v) => !v)}>{detail ? 'Ẩn lệnh' : 'Xem lệnh'}</button></div>
          <div><b>{s.n}</b> lệnh (L{s.long}/S{s.short}) · thắng <b className={s.winRate >= 50 ? 'c-up' : 'c-ref'}>{s.winRate.toFixed(0)}%</b> · TB <b className={s.avgPts >= 0 ? 'c-up' : 'c-down'}>{sg(s.avgPts)}{s.avgPts.toFixed(2)}</b> đ/lệnh</div>
          <div>Lãi TB <b className="c-up">+{s.avgWin.toFixed(1)}</b> · lỗ TB <b className="c-down">{s.avgLoss.toFixed(1)}</b> · giữ TB {s.avgBars.toFixed(0)} nến</div>
          <div>Tổng <b className={s.totalPts >= 0 ? 'c-up' : 'c-down'}>{sg(s.totalPts)}{s.totalPts.toFixed(1)} đ</b> ({sg(s.vnd)}{(s.vnd / 1e6).toFixed(1)} tr/HĐ) · PF {s.profitFactor?.toFixed(2) ?? '—'} · sụt tối đa {s.maxDD.toFixed(1)} đ</div>
          <div className="muted">Đã trừ phí {o.feePts} đ/lệnh. Tỷ lệ thắng thấp (~1/3) là bình thường với hệ theo xu hướng: lỗ nhỏ, lãi lớn. Không phải khuyến nghị đầu tư.</div>
        </div>
        {detail && (
          <div className="cp-trades"><table><thead><tr><th>Vào</th><th>Chiều</th><th>Giá</th><th>Thoát</th><th>Điểm</th></tr></thead><tbody>
            {[...r.trades].reverse().slice(0, 150).map((t) => (
              <tr key={t.time}><td>{tm(t.time)}</td><td className={t.side > 0 ? 'c-up' : 'c-down'}>{t.side > 0 ? 'L' : 'S'}</td><td>{t.entry.toFixed(1)}</td><td title={tm(t.exitTime)}>{t.exit.toFixed(1)} <span className="muted">{t.why}</span></td><td className={t.pts > 0 ? 'c-up' : 'c-down'}>{sg(t.pts)}{t.pts.toFixed(1)}</td></tr>
            ))}</tbody></table></div>
        )}
      </>}
    </div>
  );
}
