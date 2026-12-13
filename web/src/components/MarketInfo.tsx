import { useEffect, useState } from 'react';
import { api } from '../lib/api';

interface Row { s: string; ex: string; last: number; pct: number; val: number; fNet: number; fNetVal: number; volRatio: number | null }
interface Idx { code: string; name: string; value: number; chg: number; chgPc: number; val: number | null; up: number; down: number; nochg: number }
interface Br { up: number; down: number; flat: number; ceil: number; floor: number; val: number; avg20: number; valRatio: number | null; fNetVal: number; fBuyVal: number; fSellVal: number }
interface Sector { id: string; name: string; pct: number; val: number; valRatio: number | null; up: number; down: number; n: number; fNetVal: number; lead: { s: string; pct: number }[] }
interface Lv { k: string; v: number }
interface Market {
  at: number; day: string; session: string; closed: boolean; indices: Idx[]; breadth: Record<string, Br>; all: Br;
  foreignBuy: Row[]; foreignSell: Row[]; topValue: Row[]; inflow: Row[]; outflow: Row[]; sectors: Sector[];
  tech: { close: number; ma20: number; ma50: number; ma200: number; rsi: number; hi20: number; lo20: number; support: Lv[]; resistance: Lv[]; pivot: Record<string, number>; spark: { t: number; c: number; ma20: number | null }[] } | null;
  commentary: { title: string; lines: string[]; bias: string; score: number; note: string;
    scenario: { main: string; alt: string; stance: string; ps: string; support: Lv[]; resistance: Lv[]; pivot: Record<string, number> } | null } | null;
}

const ty = (v: number) => {
  const x = Math.abs(v) / 1e9;
  return `${v < 0 ? '−' : ''}${x.toLocaleString('vi-VN', { maximumFractionDigits: x < 10 ? 1 : 0 })}`;
};
const pc = (x: number) => `${x > 0 ? '+' : ''}${x.toLocaleString('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
const cl = (x: number) => (x > 0 ? 'c-up' : x < 0 ? 'c-down' : 'c-ref');
const pt = (x: number) => x.toLocaleString('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const BIAS: Record<string, string> = { 'TÍCH CỰC': 'up', 'KHẢ QUAN': 'up', 'TRUNG TÍNH': 'ref', 'THẬN TRỌNG': 'down', 'TIÊU CỰC': 'down' };

/** Thông tin thị trường: chỉ số, độ rộng, khối ngoại, dòng tiền, nhóm ngành, nhận định & kịch bản */
export function MarketInfo({ onPick }: { onPick: (s: string) => void }) {
  const [d, setD] = useState<Market | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let dead = false;
    const load = () => api<Market>('/market').then((x) => { if (!dead) { setD(x); setErr(''); } }).catch((e) => !dead && setErr(e.message));
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, 30_000);
    return () => { dead = true; clearInterval(t); };
  }, []);
  if (!d) return <div className="page"><div className="muted">{err || 'Đang tổng hợp dữ liệu thị trường…'}</div></div>;
  const c = d.commentary, sc = c?.scenario;
  const Sym = ({ s }: { s: string }) => <button className="mi-sym" onClick={() => onPick(s)} title="Xem biểu đồ">{s}</button>;

  return (
    <div className="page market-info">
      <div className="mi-indices">
        {d.indices.map((x) => (
          <div key={x.code} className="card mi-idx">
            <div className="muted">{x.name}</div>
            <div className={`mi-idx-val ${cl(x.chg)}`}>{pt(x.value)}</div>
            <div className={cl(x.chg)}>{x.chg > 0 ? '▲' : x.chg < 0 ? '▼' : '■'} {pt(Math.abs(x.chg))} ({pc(x.chgPc)})</div>
            <div className="mi-idx-sub">
              {x.val ? <span>GT {ty(x.val)} tỷ</span> : null}
              <span><b className="c-up">↑{x.up}</b> <b className="c-ref">■{x.nochg}</b> <b className="c-down">↓{x.down}</b></span>
            </div>
            {x.up + x.down + x.nochg > 0 && <div className="mi-bar"><i className="up" style={{ flex: x.up }} /><i className="ref" style={{ flex: x.nochg }} /><i className="down" style={{ flex: x.down }} /></div>}
          </div>
        ))}
      </div>

      {c && (
        <div className="card mi-comment">
          <div className="mi-c-head">
            <h3>📝 {c.title} · {d.day.split('-').reverse().join('/')}</h3>
            <span className={`mi-bias ${BIAS[c.bias] || ''}`}>Xu hướng: {c.bias}</span>
          </div>
          <ul>{c.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
          {sc ? (
            <div className="mi-scen">
              <h4>🔭 Kịch bản phiên sau</h4>
              <p><b>Kịch bản chính:</b> {sc.main}</p>
              <p><b>Kịch bản thay thế:</b> {sc.alt}</p>
              <p><b>Chiến lược tham khảo:</b> {sc.stance}</p>
              <p>{sc.ps}</p>
              <div className="mi-levels">
                <span>Hỗ trợ: {sc.support.map((x) => <b key={x.k} className="c-down">{pt(x.v)} <small>({x.k})</small></b>)}</span>
                <span>Kháng cự: {sc.resistance.map((x) => <b key={x.k} className="c-up">{pt(x.v)} <small>({x.k})</small></b>)}</span>
                <span>Pivot: <b>{pt(sc.pivot.P)}</b></span>
              </div>
            </div>
          ) : <div className="muted mi-wait">🔭 Kịch bản cho phiên sau được tổng hợp sau khi hết phiên (sau 14:45).</div>}
          <div className="muted note">{c.note}</div>
        </div>
      )}

      <div className="mi-grid">
        {d.tech && <div className="card">
          <h3>📈 VN-Index — kỹ thuật</h3>
          <Spark data={d.tech.spark} />
          <div className="muted note">{d.tech.spark.length} phiên gần nhất · nét đứt vàng: MA20</div>
          <table className="mi-tbl"><tbody>
            <tr><td>MA20 / MA50 / MA200</td><td>{[d.tech.ma20, d.tech.ma50, d.tech.ma200].map((v) => (v ? pt(v) : '—')).join(' / ')}</td></tr>
            <tr><td>RSI(14)</td><td className={d.tech.rsi >= 70 ? 'c-down' : d.tech.rsi <= 30 ? 'c-up' : ''}>{d.tech.rsi?.toLocaleString('vi-VN')}</td></tr>
            <tr><td>Đỉnh / đáy 20 phiên</td><td>{pt(d.tech.hi20)} / {pt(d.tech.lo20)}</td></tr>
          </tbody></table>
        </div>}

        <div className="card">
          <h3>📊 Độ rộng & thanh khoản</h3>
          <table className="mi-tbl"><thead><tr><th>Sàn</th><th>Tăng/Giảm</th><th>Trần/Sàn</th><th>GT khớp (tỷ)</th><th>So TB20</th><th>NN ròng (tỷ)</th></tr></thead>
            <tbody>{[...Object.entries(d.breadth), ['Tổng', d.all] as [string, Br]].map(([ex, b]) => (
              <tr key={ex} className={ex === 'Tổng' ? 'tot' : ''}><td>{ex}</td><td><b className="c-up">{b.up}</b> / <b className="c-down">{b.down}</b></td>
                <td><span className="c-ceil">{b.ceil}</span> / <span className="c-floor">{b.floor}</span></td><td>{ty(b.val)}</td>
                <td className={b.valRatio && b.valRatio >= 1 ? 'c-up' : 'c-down'}>{b.valRatio ? `${Math.round(b.valRatio * 100)}%` : '—'}</td>
                <td className={cl(b.fNetVal)}>{ty(b.fNetVal)}</td></tr>
            ))}</tbody></table>
          <div className="muted note">So TB20: giá trị khớp hôm nay so với trung bình 20 phiên (trong phiên là số tạm tính).</div>
        </div>

        <List title="🌍 Khối ngoại mua ròng" rows={d.foreignBuy} col={(r) => <td className="c-up">{ty(r.fNetVal)}</td>} head="Ròng (tỷ)" Sym={Sym} />
        <List title="🌍 Khối ngoại bán ròng" rows={d.foreignSell} col={(r) => <td className="c-down">{ty(r.fNetVal)}</td>} head="Ròng (tỷ)" Sym={Sym} />
        <List title="💰 Cổ phiếu đón dòng tiền" hint="Tăng giá, khối lượng ≥ 1,3 lần trung bình 20 phiên, giá trị ≥ 20 tỷ" rows={d.inflow}
          col={(r) => <><td>{ty(r.val)}</td><td className="c-up">×{r.volRatio?.toLocaleString('vi-VN')}</td></>} head={['GT (tỷ)', 'KL/TB20']} Sym={Sym} />
        <List title="🔻 Cổ phiếu bị bán mạnh" hint="Giảm giá, khối lượng ≥ 1,3 lần trung bình 20 phiên, giá trị ≥ 20 tỷ" rows={d.outflow}
          col={(r) => <><td>{ty(r.val)}</td><td className="c-down">×{r.volRatio?.toLocaleString('vi-VN')}</td></>} head={['GT (tỷ)', 'KL/TB20']} Sym={Sym} />
        <List title="🔥 Giá trị giao dịch lớn nhất" rows={d.topValue} col={(r) => <td>{ty(r.val)}</td>} head="GT (tỷ)" Sym={Sym} />

        <div className="card mi-sectors">
          <h3>🏭 Nhóm ngành</h3>
          <table className="mi-tbl"><thead><tr><th>Ngành</th><th>%</th><th>↑/↓</th><th>GT (tỷ)</th><th>NN (tỷ)</th><th>Mã tiêu biểu</th></tr></thead>
            <tbody>{d.sectors.map((g) => (
              <tr key={g.id}><td>{g.name}</td>
                <td className={cl(g.pct)}><span className="mi-sbar"><i className={g.pct >= 0 ? 'up' : 'down'} style={{ width: `${Math.min(100, Math.abs(g.pct) * 25)}%` }} /></span>{pc(g.pct)}</td>
                <td><b className="c-up">{g.up}</b>/<b className="c-down">{g.down}</b></td><td>{ty(g.val)}</td><td className={cl(g.fNetVal)}>{ty(g.fNetVal)}</td>
                <td className="mi-lead">{g.lead.map((x) => <span key={x.s} className={cl(x.pct)} onClick={() => onPick(x.s)}>{x.s}</span>)}</td></tr>
            ))}</tbody></table>
        </div>
      </div>
      <div className="muted note">Cập nhật {new Date(d.at).toLocaleTimeString('vi-VN')} · tự làm mới mỗi 15 giây.</div>
    </div>
  );
}

function List({ title, hint, rows, col, head, Sym }: { title: string; hint?: string; rows: Row[]; col: (r: Row) => React.ReactNode; head: string | string[]; Sym: (p: { s: string }) => JSX.Element }) {
  return (
    <div className="card">
      <h3 title={hint}>{title}</h3>
      {rows.length ? <table className="mi-tbl"><thead><tr><th>Mã</th><th>Giá</th><th>%</th>{[head].flat().map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r) => <tr key={r.s}><td><Sym s={r.s} /></td><td className={cl(r.pct)}>{r.last.toLocaleString('vi-VN')}</td><td className={cl(r.pct)}>{pc(r.pct)}</td>{col(r)}</tr>)}</tbody></table>
        : <div className="muted">Chưa có dữ liệu</div>}
      {hint && <div className="muted note">{hint}</div>}
    </div>
  );
}

function Spark({ data }: { data: { c: number; ma20: number | null }[] }) {
  if (data.length < 2) return null;
  const W = 600, H = 120;
  const vals = data.flatMap((x) => [x.c, x.ma20 ?? x.c]);
  const lo = Math.min(...vals), hi = Math.max(...vals), k = (H - 8) / (hi - lo || 1);
  const xy = (v: number, i: number) => `${((i / (data.length - 1)) * W).toFixed(1)},${(H - 4 - (v - lo) * k).toFixed(1)}`;
  const up = data[data.length - 1].c >= data[0].c;
  return (
    <svg className="mi-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
      <polyline fill="none" stroke={up ? 'var(--up)' : 'var(--down)'} strokeWidth="1.6" points={data.map((x, i) => xy(x.c, i)).join(' ')} />
      <polyline fill="none" stroke="#f0b429" strokeWidth="1.2" strokeDasharray="4 3" points={data.map((x, i) => (x.ma20 ? xy(x.ma20, i) : '')).filter(Boolean).join(' ')} />
    </svg>
  );
}
