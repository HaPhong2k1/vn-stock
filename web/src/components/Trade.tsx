import { useEffect, useMemo, useRef, useState } from 'react';
import { createChart, type UTCTimestamp } from 'lightweight-charts';
import { api } from '../lib/api';
import { feed } from '../lib/feed';
import { useStock } from '../lib/hooks';
import { fmtPrice, priceClass } from '../lib/format';
import { loadSymbols } from './SymbolSearch';
import { StockDetail } from './StockDetail';
import { isRead, markRead } from '../lib/notices';

// ---------- kiểu dữ liệu từ /api/paper
interface Order { id: string; at: number; market: 'stock' | 'ps'; sym: string; side: 'B' | 'S'; type: string; price: number; qty: number; filled: number; avgFill: number; status: string; note: string;
  cond?: { kind: string; trigger?: number; limit?: number | null; tp?: number | null; sl?: number | null; trail?: number; pct?: boolean; peak?: number; sub?: string }; validUntil?: string | null; parent?: string | null }
interface Trade { id: string; at: number; market: string; sym: string; side: 'B' | 'S'; qty: number; price: number; fee: number; tax: number; pnl: number }
interface Pos { sym: string; ex: string; qty: number; avail: number; pending: number; avg: number; last: number; ref: number; value: number; cost: number; pnl: number; pnlPct: number; lots: { qty: number; day: string; availOn: string }[] }
interface PsPos { sym: string; code: string; side: 'LONG' | 'SHORT'; qty: number; avg: number; last: number; pnl: number; margin: number }
interface Ledger { id: string; at: number; kind: string; amount: number; balance: number; note: string }
interface Account {
  capital: number; cash: number; buyingPower: number; holdCash: number; stockValue: number; psUnreal: number; psMargin: number; nav: number;
  pnl: number; pnlPct: number; todayPnl: number; realized: number; fees: number; sessions: Record<string, string>; rev?: number; resets: number; createdAt: number;
  rules: { feeBuy: number; feeSell: number; taxSell: number; psMult: number; psIM: number; psFee: number; psTax: number };
  stocks: Pos[]; ps: PsPos[]; orders: Order[]; orderHistory: Order[]; trades: Trade[]; ledger: Ledger[]; navHistory: { day: string; nav: number }[];
  resetReq: { capital: number; note: string; at: number; status: string; by?: string; doneAt?: number } | null; orderTypes: Record<string, string[]>;
  stats: { trades: number; closed: number; wins: number; losses: number; winRate: number; avgWin: number; avgLoss: number; best: number; worst: number; maxDrawdown: number };
}

const DEF_H = 560;
const vnd = (v: number) => Math.round(v).toLocaleString('vi-VN');
const sgn = (v: number) => (v > 0 ? '+' : '');
const pc = (v: number) => (v > 0 ? 'c-up' : v < 0 ? 'c-down' : 'c-ref');
const TZ = 'Asia/Ho_Chi_Minh';
const tm = (t: number) => new Date(t).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: TZ });
const dt = (t: number) => new Date(t).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: TZ });
const tickOf = (ex: string, p: number) => (ex === 'PS' ? 0.1 : ex === 'HOSE' ? (p < 10 ? 0.01 : p < 50 ? 0.05 : 0.1) : 0.1);
const STATUS: Record<string, [string, string]> = { PENDING: ['Chờ khớp', 'c-ref'], FILLED: ['Đã khớp', 'c-up'], CANCELLED: ['Đã huỷ', 'muted'], EXPIRED: ['Hết hiệu lực', 'muted'],
  WAITING: ['Chờ kích hoạt', 'c-ref'], TRIGGERED: ['Đã kích hoạt', 'c-up'], REJECTED: ['Từ chối', 'c-down'] };
// Giải thích loại lệnh (hiện khi rê chuột / chọn)
const TYPE_HINT: Record<string, string> = {
  LO: 'Lệnh giới hạn: mua/bán tại giá chỉ định hoặc tốt hơn, chờ khớp đến hết phiên (hoặc đến ngày GTD).',
  ATO: 'Lệnh mở cửa: khớp tại giá mở cửa (phiên ATO 9:00–9:15). Chỉ đặt trước 9:15.',
  ATC: 'Lệnh đóng cửa: khớp tại giá đóng cửa (phiên ATC 14:30–14:45). Chỉ đặt trước 14:45.',
  MP: 'Lệnh thị trường (HOSE): khớp ngay tại giá đối ứng tốt nhất; phần chưa khớp chuyển thành LO.',
  MOK: 'Khớp toàn bộ ngay hoặc huỷ (Match or Kill).',
  MAK: 'Khớp ngay phần có thể, huỷ phần còn lại (Match and Kill).',
  MTL: 'Thị trường chuyển giới hạn: khớp ngay giá tốt nhất, phần còn lại thành LO tại giá khớp gần nhất.',
  STOP: 'Lệnh dừng: khi giá khớp chạm GIÁ KÍCH HOẠT thì tự đặt lệnh (LO tại giá đặt hoặc lệnh thị trường). Mua: kích hoạt khi giá tăng lên; Bán: khi giá giảm xuống.',
  TPSL: 'Chốt lời / cắt lỗ (OCO): tự đóng vị thế khi giá chạm mức chốt lời HOẶC cắt lỗ, mức nào tới trước.',
  TRAIL: 'Trailing stop: tự bán khi giá giảm từ đỉnh cao nhất (kể từ lúc đặt) một khoảng cho trước (điểm hoặc %). Phái sinh SHORT: mua khi giá tăng từ đáy.',
};
const COND = ['STOP', 'TPSL', 'TRAIL'];
const KIND: Record<string, string> = { DEPOSIT: 'Nạp vốn', BUY: 'Mua CK', SELL: 'Bán CK', FEE: 'Phí', TAX: 'Thuế', PS_PNL: 'Lãi/lỗ PS' };
const SESSION: Record<string, string> = { ATO: 'ATO', CONT: 'Liên tục', ATC: 'ATC', BREAK: 'Nghỉ trưa', PRE_OPEN: 'Chưa mở cửa', CLOSED: 'Đóng cửa' };
const SESS_HELP = 'Giờ giao dịch (thứ 2–6):\nHOSE: ATO 9:00–9:15 · liên tục 9:15–11:30, 13:00–14:30 · ATC 14:30–14:45\nHNX: liên tục 9:00–11:30, 13:00–14:30 · ATC 14:30–14:45\nUPCOM: liên tục 9:00–11:30, 13:00–15:00\nPhái sinh: ATO 8:45–9:00 · liên tục 9:00–11:30, 13:00–14:30 · ATC 14:30–14:45\n\n• Lệnh thị trường (MP/MTL/MOK/MAK) chỉ đặt trong phiên liên tục.\n• Trong phiên ATO/ATC lệnh không khớp liên tục mà khớp tại giá mở/đóng cửa; không được huỷ lệnh.\n• Ngoài giờ: lệnh LO/ATO/ATC được ghi nhận cho phiên kế tiếp.';

/** Màn hình GIAO DỊCH: đặt lệnh cơ sở & phái sinh trên tài khoản ảo (mặc định 1 tỷ), theo dõi danh mục, lãi/lỗ, biến động số dư */
export function TradeView({ onSubs, onOpenChart, isAdmin = false }: { onSubs: (s: string[]) => void; onOpenChart: (s: string) => void; isAdmin?: boolean }) {
  const [acc, setAcc] = useState<Account | null>(null);
  const [err, setErr] = useState('');
  const [market, setMarket] = useState<'stock' | 'ps'>(() => (localStorage.getItem('tradeMarket') as any) || 'stock');
  const [sym, setSym] = useState(() => localStorage.getItem('tradeSym') || 'FPT');
  const [tab, setTab] = useState(() => localStorage.getItem('tradeTab') || 'pos');
  useEffect(() => { try { localStorage.setItem('tradeTab', tab); } catch { /* */ } }, [tab]);
  // chiều cao vùng bảng/biểu đồ: kéo thanh dưới đáy để chỉnh, lưu lại cho lần sau
  const [bookH, setBookH] = useState(() => Number(localStorage.getItem('tradeBookH')) || DEF_H);
  useEffect(() => { try { localStorage.setItem('tradeBookH', String(bookH)); } catch { /* */ } }, [bookH]);
  // khung đặt lệnh: kéo giãn bề rộng hoặc ẩn hẳn để biểu đồ/bảng rộng hơn
  const [tkW, setTkW] = useState(() => Number(localStorage.getItem('tradeTkW')) || 340);
  const [tkHide, setTkHide] = useState(() => localStorage.getItem('tradeTkHide') === '1');
  useEffect(() => { try { localStorage.setItem('tradeTkW', String(tkW)); localStorage.setItem('tradeTkHide', tkHide ? '1' : '0'); } catch { /* */ } }, [tkW, tkHide]);
  const ticket = useRef<{ fill: (p: Partial<{ side: 'B' | 'S'; price: number; qty: number; type: string }>) => void } | null>(null);

  // gửi kèm rev: tài khoản không đổi thì server bỏ các danh sách lịch sử (tiết kiệm băng thông), giữ bản đang có
  const revRef = useRef(0);
  useEffect(() => { revRef.current = acc?.rev || 0; }, [acc]);
  const load = () => api<Account & { partial?: boolean }>(`/paper?rev=${revRef.current}`).then((a) => {
    setAcc((prev) => {
      if (!a.partial || !prev) return a;
      const nh = prev.navHistory.slice(); if (nh.length) nh[nh.length - 1] = { ...nh[nh.length - 1], nav: Math.round(a.nav) };
      return { ...prev, ...a, navHistory: nh };
    });
    setErr('');
  }).catch((e) => setErr(e.message));
  useEffect(() => { load(); const t = setInterval(() => { if (!document.hidden) load(); }, 5000); const off = feed.onPaper(() => load()); return () => { clearInterval(t); off(); }; }, []);
  useEffect(() => { try { localStorage.setItem('tradeMarket', market); localStorage.setItem('tradeSym', sym); } catch { /* */ } }, [market, sym]);
  // nhận giá realtime cho mã đang đặt + các mã trong danh mục
  const posSyms = useMemo(() => [...(acc?.stocks.map((p) => p.sym) || []), ...(acc?.ps.map((p) => p.sym) || [])].join(','), [acc]);
  useEffect(() => { onSubs([sym, ...posSyms.split(',').filter(Boolean)]); }, [sym, posSyms]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onSubs([]), []); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (s: string, m: 'stock' | 'ps', fill?: Parameters<NonNullable<typeof ticket.current>['fill']>[0]) => {
    setMarket(m); setSym(s); if (fill) { setTkHide(false); setTimeout(() => ticket.current?.fill(fill), 0); }
  };
  if (!acc) return <div className="trade"><div className="muted" style={{ padding: 20 }}>{err || 'Đang tải tài khoản…'}</div></div>;
  const pending = acc.orders.filter((o) => o.status === 'PENDING' || o.status === 'WAITING').length;

  return (
    <div className="trade">
      <Summary acc={acc} isAdmin={isAdmin} onReset={async (cap) => {
        try {
          if (isAdmin) { if (confirm(`Làm lại từ đầu với vốn ${vnd(cap)}đ? Toàn bộ danh mục, lệnh và lịch sử hiện tại sẽ bị xoá.`)) setAcc(await api('/paper/reset', { method: 'POST', body: { capital: cap } })); return; }
          const note = prompt(`Gửi yêu cầu cấp lại vốn ${vnd(cap)}đ cho quản trị viên.\nKhi được duyệt, danh mục, lệnh và lịch sử hiện tại sẽ bị xoá.\n\nLý do (không bắt buộc):`, '');
          if (note === null) return;
          setAcc(await api('/paper/reset', { method: 'POST', body: { capital: cap, note } }));
        } catch (e: any) { alert(e.message); }
      }} onCancelReset={async () => setAcc(await api('/paper/reset', { method: 'DELETE' }))} />
      <div className={`trade-main${tkHide ? ' tk-hide' : ''}`} style={{ '--tkw': `${tkW}px` } as React.CSSProperties}>
        {tkHide
          ? <button className="tk-show" onClick={() => setTkHide(false)} title="Hiện khung đặt lệnh">▸<span>Đặt lệnh</span></button>
          : <div className="tk-wrap">
            <button className="tk-hide-btn" onClick={() => setTkHide(true)} title="Ẩn khung đặt lệnh (biểu đồ/bảng rộng hơn)">◂</button>
            <OrderTicket ref_={ticket} acc={acc} market={market} setMarket={setMarket} sym={sym} setSym={setSym} onDone={(a) => setAcc(a)} onOpenChart={onOpenChart} />
            <div className="tk-resize" title="Kéo để chỉnh bề rộng · nhấp đúp để đặt lại" onDoubleClick={() => setTkW(340)}
              onPointerDown={(e) => {
                e.preventDefault();
                const x0 = e.clientX, w0 = tkW;
                const mv = (ev: PointerEvent) => setTkW(Math.max(280, Math.min(560, w0 + ev.clientX - x0)));
                const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); document.body.classList.remove('resizing'); };
                addEventListener('pointermove', mv); addEventListener('pointerup', up); document.body.classList.add('resizing');
              }} />
          </div>}
        <section className="trade-book card">
          <div className="tb-tabs">
            {([['pos', `Danh mục CK (${acc.stocks.length})`], ['ps', `Vị thế phái sinh (${acc.ps.length})`], ['orders', `Sổ lệnh hôm nay${pending ? ` · ${pending} chờ` : ''}`], ['hist', 'Lịch sử lệnh'], ['trades', 'Lịch sử khớp'], ['ledger', 'Biến động số dư'], ['perf', 'Hiệu quả'], ['chart', '📈 Biểu đồ kỹ thuật']] as const).map(([k, l]) => (
              <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
            ))}
          </div>
          <div className={`tb-body${tab === 'chart' ? ' tb-chart' : ''}`} style={{ height: bookH }}>
            {tab === 'pos' && <Positions acc={acc} onSell={(p) => pick(p.sym, 'stock', { side: 'S', qty: p.avail, price: p.last })} onBuy={(p) => pick(p.sym, 'stock', { side: 'B', price: p.last })} onChart={onOpenChart} />}
            {tab === 'ps' && <PsPositions acc={acc} onClose={(p) => pick(p.sym, 'ps', { side: p.side === 'LONG' ? 'S' : 'B', qty: p.qty, type: 'MTL' })} onChart={onOpenChart} />}
            {tab === 'orders' && <Orders list={acc.orders} onCancel={async (o) => { try { setAcc(await api(`/paper/orders/${o.id}`, { method: 'DELETE' })); } catch (e: any) { alert(e.message); } }} />}
            {tab === 'hist' && <Orders list={acc.orderHistory} showDay />}
            {tab === 'trades' && <Trades list={acc.trades} />}
            {tab === 'ledger' && <LedgerView list={acc.ledger} />}
            {tab === 'perf' && <Performance acc={acc} />}
            {tab === 'chart' && <StockDetail key={sym} sym={sym} embed full={false} wide={false} onWide={() => {}} onClose={() => {}}
              onFull={() => onOpenChart(sym)} onPick={(x) => { setMarket(x.startsWith('VN30F') ? 'ps' : 'stock'); setSym(x); }} />}
          </div>
          <div className="tb-resize" title="Kéo xuống/lên để chỉnh chiều cao · nhấp đúp để đặt lại" onDoubleClick={() => setBookH(DEF_H)}
            onPointerDown={(e) => {
              e.preventDefault();
              const y0 = e.clientY, h0 = bookH;
              const mv = (ev: PointerEvent) => setBookH(Math.max(220, Math.min(2000, h0 + ev.clientY - y0)));
              const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); document.body.classList.remove('resizing', 'resizing-h'); };
              addEventListener('pointermove', mv); addEventListener('pointerup', up); document.body.classList.add('resizing', 'resizing-h');
            }}><span /></div>
        </section>
      </div>
    </div>
  );
}

/** Kết quả yêu cầu cấp lại vốn: hiện 1 lần, có nút ✕, tự ẩn sau 30 giây (đánh dấu đã đọc ở chuông thông báo) */
function ResetResult({ req }: { req: Account['resetReq'] }) {
  const id = req && req.status !== 'PENDING' && req.doneAt && Date.now() - req.doneAt < 7 * 86400e3 ? `reset:${req.doneAt}` : '';
  const [gone, setGone] = useState(() => !id || isRead(id));
  useEffect(() => { setGone(!id || isRead(id)); }, [id]);
  const close = () => { setGone(true); if (id) markRead([id]); };
  useEffect(() => { if (gone) return; const t = setTimeout(close, 30_000); return () => clearTimeout(t); }, [gone, id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (gone || !req) return null;
  const ok = req.status === 'APPROVED';
  return (
    <span className={`ts-req fade ${ok ? 'ok' : 'no'}`} role="status">
      {ok ? '✅ Yêu cầu cấp lại vốn đã được duyệt' : '❌ Yêu cầu cấp lại vốn bị từ chối'}
      <button className="x" onClick={close} title="Đóng (tự ẩn sau 30 giây)">✕</button>
    </span>
  );
}

function Summary({ acc, onReset, onCancelReset, isAdmin }: { acc: Account; onReset: (cap: number) => void; onCancelReset: () => void; isAdmin: boolean }) {
  const [cap, setCap] = useState(1e9);
  // Thu gọn: chỉ còn 1 dòng (NAV · lãi/lỗ · sức mua) để phần bên dưới có thêm chiều cao
  const [mini, setMini] = useState(() => { try { return localStorage.getItem('tradeSumMini') === '1'; } catch { return false; } });
  useEffect(() => { try { localStorage.setItem('tradeSumMini', mini ? '1' : '0'); } catch { /* */ } }, [mini]);
  const items: [string, React.ReactNode, string?][] = [
    ['Tài sản ròng (NAV)', <b>{vnd(acc.nav)}</b>],
    ['Lãi/lỗ tổng', <b className={pc(acc.pnl)}>{sgn(acc.pnl)}{vnd(acc.pnl)} <small>({sgn(acc.pnlPct)}{acc.pnlPct.toFixed(2)}%)</small></b>, `So với vốn ban đầu ${vnd(acc.capital)}đ`],
    ['Lãi/lỗ hôm nay', <b className={pc(acc.todayPnl)}>{sgn(acc.todayPnl)}{vnd(acc.todayPnl)}</b>, 'So với NAV cuối phiên trước'],
    ['Tiền mặt', <b>{vnd(acc.cash)}</b>, acc.holdCash ? `Đang phong toả cho lệnh chờ: ${vnd(acc.holdCash)}đ` : undefined],
    ['Sức mua', <b className="c-up">{vnd(Math.max(0, acc.buyingPower))}</b>, 'Tiền mặt − tiền giữ cho lệnh chờ − ký quỹ phái sinh − lỗ PS chưa chốt'],
    ['Giá trị cổ phiếu', <b>{vnd(acc.stockValue)}</b>],
    ['Ký quỹ PS', <b>{vnd(acc.psMargin)}</b>, `${acc.rules.psIM * 100}% giá trị hợp đồng`],
    ['Lãi/lỗ PS chưa chốt', <b className={pc(acc.psUnreal)}>{sgn(acc.psUnreal)}{vnd(acc.psUnreal)}</b>],
  ];
  return (
    <section className={`trade-sum${mini ? ' mini' : ''}`}>
      <div className="ts-head">
        <button className="ts-toggle" onClick={() => setMini((v) => !v)} title={mini ? 'Mở rộng thông tin tài khoản' : 'Thu nhỏ để phần bên dưới hiển thị dài hơn'}>{mini ? '▸' : '▾'}</button>
        <div><b>💼 Tài khoản</b>{!mini && <span className="muted"> · vốn {vnd(acc.capital)}đ · mở {new Date(acc.createdAt).toLocaleDateString('vi-VN')}</span>}</div>
        {mini && <div className="ts-inline">
          <span>NAV <b>{vnd(acc.nav)}</b></span>
          <span>Lãi/lỗ <b className={pc(acc.pnl)}>{sgn(acc.pnl)}{vnd(acc.pnl)} ({sgn(acc.pnlPct)}{acc.pnlPct.toFixed(2)}%)</b></span>
          <span>Hôm nay <b className={pc(acc.todayPnl)}>{sgn(acc.todayPnl)}{vnd(acc.todayPnl)}</b></span>
          <span>Sức mua <b className="c-up">{vnd(Math.max(0, acc.buyingPower))}</b></span>
        </div>}
        <span className="ts-sessions" title={SESS_HELP}>
          {Object.entries(acc.sessions || {}).map(([ex, s]) => <span key={ex} className={`ts-session ${s === 'CONT' ? 'on' : s === 'ATO' || s === 'ATC' ? 'auct' : ''}`}>● {ex === 'PS' ? 'PS' : ex} {SESSION[s] || s}</span>)}
        </span>
        {!mini && <div className="ts-reset">
          <select value={cap} onChange={(e) => setCap(+e.target.value)}>{[100e6, 500e6, 1e9, 2e9, 5e9, 10e9].map((v) => <option key={v} value={v}>{v >= 1e9 ? `${v / 1e9} tỷ` : `${v / 1e6} triệu`}</option>)}</select>
          {acc.resetReq?.status === 'PENDING' && !isAdmin
            ? <><span className="ts-req">⏳ Đang chờ duyệt cấp lại {vnd(acc.resetReq.capital)}đ</span><button onClick={onCancelReset}>Huỷ yêu cầu</button></>
            : <button onClick={() => onReset(cap)} title={isAdmin ? 'Xoá toàn bộ và bắt đầu lại với số vốn đã chọn' : 'Gửi yêu cầu cấp lại vốn — quản trị viên duyệt mới được làm lại tài khoản'}>{isAdmin ? '↺ Làm lại' : '↺ Xin cấp lại vốn'}</button>}
        </div>}
        <ResetResult req={acc.resetReq} />
      </div>
      {!mini && <div className="ts-grid">{items.map(([k, v, t]) => <div key={k} title={t}><span>{k}</span>{v}</div>)}</div>}
    </section>
  );
}

// ---------------- Phiếu lệnh
function OrderTicket({ ref_, acc, market, setMarket, sym, setSym, onDone, onOpenChart }: {
  ref_: React.MutableRefObject<any>; acc: Account; market: 'stock' | 'ps'; setMarket: (m: 'stock' | 'ps') => void; sym: string; setSym: (s: string) => void; onDone: (a: Account) => void; onOpenChart: (s: string) => void;
}) {
  const st = useStock(sym);
  const [side, setSide] = useState<'B' | 'S'>('B');
  const [type, setType] = useState<string>('LO');
  const [cf, setCf] = useState({ trigger: '', subType: 'LO', tp: '', sl: '', trail: '', trailPct: false, gtd: '' });
  const [price, setPrice] = useState('');
  const [qty, setQty] = useState('');
  const [q, setQ] = useState(sym);
  const [list, setList] = useState<{ s: string; name: string; ex: string; type: string }[]>([]);
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => { loadSymbols().then(setList); }, []);
  // đổi mã: điền sẵn giá khớp gần nhất (hoặc tham chiếu)
  useEffect(() => { setQ(sym); setMsg({}); const s0 = feed.stocks.get(sym); setPrice(s0 && (s0.last || s0.ref) ? String(s0.last || s0.ref) : ''); }, [sym]);
  const r = acc.rules, ps = market === 'ps';
  const ex = st?.ex || (ps ? 'PS' : 'HOSE');
  const num = (v: unknown) => (typeof v === 'number' && v > 0 ? v : 0);
  const allowed = acc.orderTypes?.[ex] || ['LO'];
  useEffect(() => { if (!allowed.includes(type) && !COND.includes(type)) setType('LO'); }, [ex]); // eslint-disable-line react-hooks/exhaustive-deps
  const isCond = COND.includes(type), priced = type === 'LO' || (type === 'STOP' && cf.subType === 'LO');
  const mkt = (side === 'B' ? num(st?.a?.[0]?.[0]) || num(st?.ceil) : num(st?.b?.[0]?.[0]) || num(st?.floor)) || num(st?.last);
  const p = priced ? Number(price) || 0 : type === 'STOP' ? Number(cf.trigger) || mkt : type === 'TPSL' ? Number(cf.tp || cf.sl) || mkt : mkt;
  const n = Number(qty) || 0;
  // giá mặc định = giá khớp gần nhất
  useEffect(() => { if (!price && st && (st.last || st.ref)) setPrice(String(st.last || st.ref)); }, [st?.s, !!st]); // eslint-disable-line react-hooks/exhaustive-deps
  ref_.current = { fill: (f: any) => { if (f.side) setSide(f.side); if (f.type) setType(f.type); if (f.price) setPrice(String(f.price)); if (f.qty !== undefined) setQty(String(f.qty)); } };

  const pos = acc.stocks.find((x) => x.sym === sym), psPos = acc.ps.find((x) => x.sym === sym);
  const bp = Math.max(0, acc.buyingPower);
  const maxQty = !p ? 0 : ps
    ? (() => { const opp = psPos && ((side === 'B' && psPos.side === 'SHORT') || (side === 'S' && psPos.side === 'LONG')) ? psPos.qty : 0; return opp + Math.floor(bp / (p * r.psMult * r.psIM + r.psFee)); })()
    : side === 'B' ? Math.floor(bp / (p * 1000 * (1 + r.feeBuy)) / 100) * 100 : pos?.avail || 0;
  const value = ps ? n * p * r.psMult : n * p * 1000;
  const cost = ps ? n * r.psFee + n * p * r.psMult * r.psIM * r.psTax / 2 : side === 'B' ? value * r.feeBuy : value * (r.feeSell + r.taxSell);
  const step = tickOf(ex, p || 1), lot = ps ? 1 : 100;
  const bump = (d: number) => setPrice(String(Math.round(((Number(price) || p) + d * step) / step) * step).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, ''));
  const setPct = (k: number) => setQty(String(ps ? Math.floor(maxQty * k) : Math.floor((maxQty * k) / 100) * 100));
  const results = useMemo(() => {
    const qq = q.trim().toUpperCase();
    if (!qq || qq === sym) return [];
    return list.filter((x) => (ps ? x.type === 'futures' : x.type === 'stock' || x.type === 'etf') && (x.s.startsWith(qq) || x.name.toUpperCase().includes(qq))).slice(0, 8);
  }, [q, list, ps, sym]);

  const submit = async () => {
    setMsg({});
    if (!st) { setMsg({ err: 'Chọn mã hợp lệ' }); return; }
    const how = type === 'LO' ? `LO giá ${price}` : type === 'STOP' ? `lệnh dừng: kích hoạt khi giá ${side === 'B' ? '≥' : '≤'} ${cf.trigger} → ${cf.subType === 'MP' ? 'lệnh thị trường' : `LO giá ${price}`}`
      : type === 'TPSL' ? `chốt lời ${cf.tp || '—'} / cắt lỗ ${cf.sl || '—'}` : type === 'TRAIL' ? `trailing stop ${cf.trail}${cf.trailPct ? '%' : ' điểm'}` : `${type} (${TYPE_HINT[type]?.split(':')[0]})`;
    const txt = `${side === 'B' ? (ps ? 'MUA (LONG)' : 'MUA') : ps ? 'BÁN (SHORT)' : 'BÁN'} ${n.toLocaleString('vi-VN')} ${ps ? 'HĐ ' : ''}${sym} — ${how}${cf.gtd ? `\nHiệu lực đến ${cf.gtd.split('-').reverse().join('/')}` : ''}\nGiá trị ≈ ${vnd(value)}đ, phí + thuế ≈ ${vnd(cost)}đ`;
    if (!confirm(`Xác nhận đặt lệnh:\n${txt}`)) return;
    setBusy(true);
    try {
      const body: Record<string, unknown> = { market, sym, side, type, price: Number(price), qty: n, validUntil: cf.gtd || undefined };
      if (type === 'STOP') Object.assign(body, { trigger: Number(cf.trigger), subType: cf.subType });
      if (type === 'TPSL') Object.assign(body, { tp: Number(cf.tp) || null, sl: Number(cf.sl) || null });
      if (type === 'TRAIL') Object.assign(body, { trail: Number(cf.trail), trailPct: cf.trailPct });
      const res = await api<{ order: Order; account: Account }>('/paper/orders', { method: 'POST', body });
      onDone(res.account);
      const o = res.order;
      setMsg({ ok: o.status === 'FILLED' ? `✅ Đã khớp ${n.toLocaleString('vi-VN')} ${sym} giá ${o.avgFill}` : o.status === 'WAITING' ? '🎯 Lệnh điều kiện đã lưu — chờ giá chạm điều kiện để kích hoạt'
        : o.status === 'CANCELLED' ? `⚠ ${o.note}` : `🕓 Lệnh đã vào sổ, chờ khớp${o.note ? ` · ${o.note}` : ''} (${type === 'ATO' ? 'khớp giá mở cửa' : type === 'ATC' ? 'khớp giá đóng cửa' : acc.sessions?.[market === 'ps' ? 'PS' : ex] === 'CONT' ? 'giá chưa chạm' : 'chờ phiên khớp lệnh'})` });
      setQty('');
    } catch (e: any) { setMsg({ err: e.message }); }
    setBusy(false);
  };

  const lv = (arr: any[] | undefined, i: number) => arr?.[i] || [];
  return (
    <section className="ticket card">
      <div className="tk-market">
        <button className={!ps ? 'on' : ''} onClick={() => { setMarket('stock'); if (sym.startsWith('VN30F')) setSym('FPT'); }}>Cơ sở</button>
        <button className={ps ? 'on' : ''} onClick={() => { setMarket('ps'); if (!sym.startsWith('VN30F')) setSym('VN30F1M'); }}>Phái sinh</button>
      </div>
      <div className="tk-sym">
        <input value={q} onChange={(e) => setQ(e.target.value.toUpperCase())} onKeyDown={(e) => { if (e.key === 'Enter' && results[0]) setSym(results[0].s); }} placeholder={ps ? 'VN30F1M' : 'Mã CK'} />
        {results.length > 0 && <div className="tk-results">{results.map((x) => <div key={x.s} onMouseDown={() => setSym(x.s)}><b>{x.s}</b> <span className="muted">{x.name}</span></div>)}</div>}
        <button className="link" onClick={() => onOpenChart(sym)} title="Mở biểu đồ">📈</button>
      </div>
      {st ? <>
        <div className="tk-quote">
          <div><b className={`tk-last ${priceClass(st.last, st)}`}>{fmtPrice(st.last || st.ref)}</b> <span className={pc(st.chg)}>{sgn(st.chg)}{st.chg?.toFixed(ps ? 1 : 2)} ({sgn(st.chgPc)}{st.chgPc?.toFixed(2)}%)</span></div>
          <div className="tk-rf">
            <span className="c-ceil" onClick={() => setPrice(String(st.ceil))} title="Giá trần">Trần {fmtPrice(st.ceil)}</span>
            <span className="c-ref" onClick={() => setPrice(String(st.ref))} title="Giá tham chiếu">TC {fmtPrice(st.ref)}</span>
            <span className="c-floor" onClick={() => setPrice(String(st.floor))} title="Giá sàn">Sàn {fmtPrice(st.floor)}</span>
          </div>
        </div>
        <table className="tk-depth">
          <thead><tr><th>KL mua</th><th>Giá mua</th><th>Giá bán</th><th>KL bán</th></tr></thead>
          <tbody>{[0, 1, 2].map((i) => (
            <tr key={i}>
              <td>{lv(st.b, i)[1]?.toLocaleString('vi-VN')}</td>
              <td className={`clickable ${priceClass(lv(st.b, i)[0], st)}`} onClick={() => typeof lv(st.b, i)[0] === 'number' && setPrice(String(lv(st.b, i)[0]))}>{fmtPrice(lv(st.b, i)[0])}</td>
              <td className={`clickable ${priceClass(lv(st.a, i)[0], st)}`} onClick={() => typeof lv(st.a, i)[0] === 'number' && setPrice(String(lv(st.a, i)[0]))}>{fmtPrice(lv(st.a, i)[0])}</td>
              <td>{lv(st.a, i)[1]?.toLocaleString('vi-VN')}</td>
            </tr>
          ))}</tbody>
        </table>
      </> : <div className="muted note">Chọn mã để xem giá…</div>}

      <div className="tk-side">
        <button className={`buy ${side === 'B' ? 'on' : ''}`} onClick={() => setSide('B')}>{ps ? 'MUA / LONG' : 'MUA'}</button>
        <button className={`sell ${side === 'S' ? 'on' : ''}`} onClick={() => setSide('S')}>{ps ? 'BÁN / SHORT' : 'BÁN'}</button>
      </div>
      <div className="tk-row">
        <label>Loại lệnh</label>
        <div className="tk-types">{allowed.map((t) => <button key={t} className={type === t ? 'on' : ''} onClick={() => setType(t)} title={TYPE_HINT[t]}>{t}</button>)}</div>
      </div>
      <div className="tk-row">
        <label>Lệnh điều kiện</label>
        <div className="tk-types cond">{COND.map((t) => <button key={t} className={type === t ? 'on' : ''} onClick={() => setType(t)} title={TYPE_HINT[t]}>{t === 'STOP' ? 'Dừng' : t === 'TPSL' ? 'TP / SL' : 'Trailing'}</button>)}</div>
      </div>
      <div className="tk-hint">{TYPE_HINT[type]}</div>
      {type === 'STOP' && <>
        <div className="tk-row"><label>Giá kích hoạt</label><input className="tk-in" value={cf.trigger} onChange={(e) => { const v = e.target.value.replace(',', '.'); setCf({ ...cf, trigger: v }); if (Number(v) > 0) setPrice(v); }} placeholder={side === 'B' ? `> ${fmtPrice(st?.last)}` : `< ${fmtPrice(st?.last)}`} inputMode="decimal" /></div>
        <div className="tk-row"><label>Khi kích hoạt</label><div className="tk-seg">{(['LO', 'MP'] as const).map((t) => <button key={t} className={cf.subType === t ? 'on' : ''} onClick={() => setCf({ ...cf, subType: t })}>{t === 'LO' ? 'Đặt LO' : 'Lệnh thị trường'}</button>)}</div></div>
      </>}
      {type === 'TPSL' && <>
        <div className="tk-row"><label>Giá chốt lời</label><input className="tk-in" value={cf.tp} onChange={(e) => setCf({ ...cf, tp: e.target.value.replace(',', '.') })} placeholder={side === 'S' ? 'cao hơn giá hiện tại' : 'thấp hơn giá hiện tại'} inputMode="decimal" /></div>
        <div className="tk-row"><label>Giá cắt lỗ</label><input className="tk-in" value={cf.sl} onChange={(e) => setCf({ ...cf, sl: e.target.value.replace(',', '.') })} placeholder={side === 'S' ? 'thấp hơn giá hiện tại' : 'cao hơn giá hiện tại'} inputMode="decimal" /></div>
      </>}
      {type === 'TRAIL' && (
        <div className="tk-row"><label>Khoảng trượt</label><div className="tk-trail"><input className="tk-in" value={cf.trail} onChange={(e) => setCf({ ...cf, trail: e.target.value.replace(',', '.') })} placeholder={cf.trailPct ? 'VD 3' : ps ? 'VD 5' : 'VD 1.5'} inputMode="decimal" />
          <div className="tk-seg">{[false, true].map((v) => <button key={String(v)} className={cf.trailPct === v ? 'on' : ''} onClick={() => setCf({ ...cf, trailPct: v })}>{v ? '%' : ps ? 'điểm' : 'giá'}</button>)}</div></div></div>
      )}
      {(priced || type === 'LO') && (
        <div className="tk-row">
          <label>{type === 'STOP' ? 'Giá đặt LO' : 'Giá'} {ps ? '(điểm)' : '(x1000đ)'}</label>
          <div className="tk-num"><button onClick={() => bump(-1)}>−</button>
            <input value={price} onChange={(e) => setPrice(e.target.value.replace(',', '.'))} inputMode="decimal" />
            <button onClick={() => bump(1)}>+</button></div>
        </div>
      )}
      {!priced && !isCond && <div className="tk-row"><label>Giá</label><b className="tk-mk">{type}{type === 'ATO' ? ' · giá mở cửa' : type === 'ATC' ? ' · giá đóng cửa' : ' · giá thị trường'}</b></div>}
      <div className="tk-row">
        <label>Khối lượng {ps ? '(HĐ)' : '(CP)'}</label>
        <div className="tk-num"><button onClick={() => setQty(String(Math.max(0, n - lot)))}>−</button>
          <input value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, ''))} inputMode="numeric" placeholder={ps ? '1' : '100'} />
          <button onClick={() => setQty(String(n + lot))}>+</button></div>
      </div>
      {(type === 'LO' || isCond) && (
        <div className="tk-row"><label title="GTD: lệnh có hiệu lực nhiều ngày (tối đa 30 ngày làm việc). Để trống = trong ngày">Hiệu lực đến</label>
          <input className="tk-in" type="date" value={cf.gtd} min={new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10)} onChange={(e) => setCf({ ...cf, gtd: e.target.value })} /></div>
      )}
      <div className="tk-pct">{[0.25, 0.5, 0.75, 1].map((k) => <button key={k} onClick={() => setPct(k)}>{k * 100}%</button>)}
        <span className="muted">Tối đa: <b className="clickable" onClick={() => setPct(1)}>{maxQty.toLocaleString('vi-VN')}</b></span></div>
      <dl className="tk-info">
        <dt>Sức mua</dt><dd>{vnd(bp)}</dd>
        {!ps && side === 'S' && <><dt>CP khả dụng</dt><dd>{(pos?.avail || 0).toLocaleString('vi-VN')}{pos && pos.pending > 0 ? <span className="muted"> · chờ về {pos.pending.toLocaleString('vi-VN')}</span> : null}</dd></>}
        {ps && <><dt>Vị thế hiện có</dt><dd>{psPos ? <span className={psPos.side === 'LONG' ? 'c-up' : 'c-down'}>{psPos.side} {psPos.qty} HĐ @ {psPos.avg}</span> : '—'}</dd>
          <dt>Ký quỹ cần (ước)</dt><dd>{vnd(n * p * r.psMult * r.psIM)}</dd></>}
        <dt>Giá trị lệnh</dt><dd>{vnd(value)}</dd>
        <dt>Phí + thuế (ước)</dt><dd>{vnd(cost)}</dd>
      </dl>
      <button className={`tk-submit ${side === 'B' ? 'buy' : 'sell'}`} disabled={busy || !n || !p} onClick={submit}>
        {busy ? 'Đang gửi…' : `${isCond ? 'ĐẶT LỆNH ĐIỀU KIỆN ' : ''}${side === 'B' ? (ps ? 'LONG' : 'MUA') : ps ? 'SHORT' : 'BÁN'} ${sym}${!isCond && type !== 'LO' ? ` · ${type}` : ''}`}</button>
      {msg.err && <div className="tk-msg bad">{msg.err}</div>}
      {msg.ok && <div className="tk-msg good">{msg.ok}</div>}
      <div className="muted note">{ps
        ? `1 điểm = ${vnd(r.psMult)}đ/HĐ · ký quỹ ${r.psIM * 100}% · phí ${vnd(r.psFee)}đ/HĐ/chiều + thuế ${r.psTax * 100}% × giá trị × ký quỹ / 2`
        : `Lô 100 CP · phí mua ${r.feeBuy * 100}% · phí bán ${r.feeSell * 100}% + thuế ${r.taxSell * 100}% · CP mua về bán được sau T+2`}</div>
    </section>
  );
}

// ---------------- Bảng dưới
function Positions({ acc, onSell, onBuy, onChart }: { acc: Account; onSell: (p: Pos) => void; onBuy: (p: Pos) => void; onChart: (s: string) => void }) {
  if (!acc.stocks.length) return <div className="muted empty">Chưa có cổ phiếu. Đặt lệnh MUA ở phiếu lệnh bên trái.</div>;
  const tot = acc.stocks.reduce((s, p) => ({ v: s.v + p.value, c: s.c + p.cost }), { v: 0, c: 0 });
  return (
    <table className="grid tb">
      <thead><tr><th>Mã</th><th>Tổng KL</th><th>Khả dụng</th><th>Chờ về (T+2)</th><th>Giá vốn</th><th>Giá TT</th><th>Giá trị vốn</th><th>Giá trị TT</th><th>Lãi/lỗ</th><th>%</th><th /></tr></thead>
      <tbody>{acc.stocks.map((p) => (
        <tr key={p.sym}>
          <td><a onClick={() => onChart(p.sym)}><b>{p.sym}</b></a> <span className="muted">{p.ex}</span></td>
          <td>{p.qty.toLocaleString('vi-VN')}</td><td>{p.avail.toLocaleString('vi-VN')}</td>
          <td title={p.lots.filter((l) => l.availOn > new Date().toISOString().slice(0, 10)).map((l) => `${l.qty} CP về ${l.availOn.split('-').reverse().join('/')}`).join('\n')}>{p.pending ? p.pending.toLocaleString('vi-VN') : '—'}</td>
          <td>{p.avg.toFixed(2)}</td><td className={pc(p.last - p.ref)}>{fmtPrice(p.last)}</td>
          <td>{vnd(p.cost)}</td><td>{vnd(p.value)}</td>
          <td className={pc(p.pnl)}>{sgn(p.pnl)}{vnd(p.pnl)}</td><td className={pc(p.pnl)}>{sgn(p.pnlPct)}{p.pnlPct.toFixed(2)}%</td>
          <td className="row-act"><button className="buy-s" onClick={() => onBuy(p)}>Mua</button><button className="sell-s" disabled={!p.avail} onClick={() => onSell(p)}>Bán</button></td>
        </tr>
      ))}</tbody>
      <tfoot><tr><td colSpan={6}>Tổng</td><td>{vnd(tot.c)}</td><td>{vnd(tot.v)}</td><td className={pc(tot.v - tot.c)}>{sgn(tot.v - tot.c)}{vnd(tot.v - tot.c)}</td><td className={pc(tot.v - tot.c)}>{tot.c ? `${sgn(tot.v - tot.c)}${(((tot.v - tot.c) / tot.c) * 100).toFixed(2)}%` : ''}</td><td /></tr></tfoot>
    </table>
  );
}

function PsPositions({ acc, onClose, onChart }: { acc: Account; onClose: (p: PsPos) => void; onChart: (s: string) => void }) {
  if (!acc.ps.length) return <div className="muted empty">Chưa có vị thế phái sinh. Chọn tab Phái sinh ở phiếu lệnh để mở Long/Short VN30F.</div>;
  return (
    <table className="grid tb">
      <thead><tr><th>Mã</th><th>Vị thế</th><th>Số HĐ</th><th>Giá vốn</th><th>Giá TT</th><th>Chênh (điểm)</th><th>Lãi/lỗ</th><th>Ký quỹ</th><th /></tr></thead>
      <tbody>{acc.ps.map((p) => {
        const d = (p.last - p.avg) * (p.side === 'LONG' ? 1 : -1);
        return (
          <tr key={p.sym}>
            <td><a onClick={() => onChart(p.sym)}><b>{p.sym}</b></a> <span className="muted">{p.code}</span></td>
            <td><span className={`tag ${p.side === 'LONG' ? 'buy' : 'sell'}`}>{p.side}</span></td>
            <td>{p.qty}</td><td>{p.avg.toFixed(1)}</td><td>{p.last.toFixed(1)}</td>
            <td className={pc(d)}>{sgn(d)}{d.toFixed(1)}</td><td className={pc(p.pnl)}>{sgn(p.pnl)}{vnd(p.pnl)}</td><td>{vnd(p.margin)}</td>
            <td className="row-act"><button className="sell-s" onClick={() => onClose(p)} title="Điền lệnh đóng vị thế (MTL — thị trường) vào phiếu lệnh">Đóng vị thế</button></td>
          </tr>
        );
      })}</tbody>
    </table>
  );
}

function Orders({ list, onCancel, showDay }: { list: Order[]; onCancel?: (o: Order) => void; showDay?: boolean }) {
  if (!list.length) return <div className="muted empty">Chưa có lệnh.</div>;
  return (
    <table className="grid tb">
      <thead><tr><th>Thời gian</th><th>Mã</th><th>Lệnh</th><th>Loại</th><th>Giá đặt</th><th>KL</th><th>KL khớp</th><th>Giá khớp</th><th>Trạng thái</th>{onCancel && <th />}</tr></thead>
      <tbody>{list.map((o) => {
        const [s, c] = STATUS[o.status] || [o.status, ''];
        return (
          <tr key={o.id}>
            <td>{showDay ? dt(o.at) : tm(o.at)}</td><td><b>{o.sym}</b></td>
            <td className={o.side === 'B' ? 'c-up' : 'c-down'}>{o.side === 'B' ? (o.market === 'ps' ? 'Long' : 'Mua') : o.market === 'ps' ? 'Short' : 'Bán'}</td>
            <td title={TYPE_HINT[o.type]}>{o.type}{o.validUntil ? ' · GTD' : ''}</td><td title={o.note}>{condText(o)}</td><td>{o.qty.toLocaleString('vi-VN')}</td><td>{o.filled.toLocaleString('vi-VN')}</td>
            <td>{o.avgFill || ''}</td><td className={c} title={o.note}>{s}</td>
            {onCancel && <td>{(o.status === 'PENDING' || o.status === 'WAITING') && <button onClick={() => onCancel(o)}>Huỷ</button>}</td>}
          </tr>
        );
      })}</tbody>
    </table>
  );
}

function condText(o: Order) {
  const c = o.cond;
  if (!c) return ['LO'].includes(o.type) ? String(o.price) : o.type;
  if (c.kind === 'STOP') return `KH ${o.side === 'B' ? '≥' : '≤'} ${c.trigger} → ${c.sub === 'LO' ? `LO ${c.limit}` : 'TT'}`;
  if (c.kind === 'TPSL') return `TP ${c.tp ?? '—'} / SL ${c.sl ?? '—'}`;
  return `Trượt ${c.trail}${c.pct ? '%' : ''} (đỉnh ${c.peak})`;
}

function Trades({ list }: { list: Trade[] }) {
  if (!list.length) return <div className="muted empty">Chưa có lệnh khớp.</div>;
  return (
    <table className="grid tb">
      <thead><tr><th>Thời gian</th><th>Mã</th><th>Lệnh</th><th>KL</th><th>Giá khớp</th><th>Giá trị</th><th>Phí</th><th>Thuế</th><th>Lãi/lỗ chốt</th></tr></thead>
      <tbody>{list.map((t) => (
        <tr key={t.id}>
          <td>{dt(t.at)}</td><td><b>{t.sym}</b></td><td className={t.side === 'B' ? 'c-up' : 'c-down'}>{t.side === 'B' ? (t.market === 'ps' ? 'Long' : 'Mua') : t.market === 'ps' ? 'Short' : 'Bán'}</td>
          <td>{t.qty.toLocaleString('vi-VN')}</td><td>{t.price}</td><td>{vnd(t.qty * t.price * (t.market === 'ps' ? 100000 : 1000))}</td>
          <td>{vnd(t.fee)}</td><td>{t.tax ? vnd(t.tax) : ''}</td><td className={pc(t.pnl)}>{t.pnl ? `${sgn(t.pnl)}${vnd(t.pnl)}` : ''}</td>
        </tr>
      ))}</tbody>
    </table>
  );
}

function LedgerView({ list }: { list: Ledger[] }) {
  return (
    <table className="grid tb">
      <thead><tr><th>Thời gian</th><th>Loại</th><th>Nội dung</th><th>Phát sinh</th><th>Số dư</th></tr></thead>
      <tbody>{list.map((l) => (
        <tr key={l.id}><td>{dt(l.at)}</td><td>{KIND[l.kind] || l.kind}</td><td className="muted">{l.note}</td>
          <td className={pc(l.amount)}>{sgn(l.amount)}{vnd(l.amount)}</td><td><b>{vnd(l.balance)}</b></td></tr>
      ))}</tbody>
    </table>
  );
}

function Performance({ acc }: { acc: Account }) {
  const el = useRef<HTMLDivElement>(null);
  const s = acc.stats;
  useEffect(() => {
    if (!el.current) return;
    const dark = matchMedia('(prefers-color-scheme: dark)').matches;
    const c = createChart(el.current, { autoSize: true, layout: { background: { color: 'transparent' }, textColor: dark ? '#c9d1d9' : '#333' },
      grid: { vertLines: { visible: false }, horzLines: { color: dark ? '#222a35' : '#eee' } }, rightPriceScale: { borderVisible: false }, timeScale: { borderVisible: false } });
    const up = acc.nav >= acc.capital;
    const ser = c.addAreaSeries({ lineColor: up ? '#0ecb81' : '#f6465d', topColor: up ? 'rgba(14,203,129,.3)' : 'rgba(246,70,93,.3)', bottomColor: 'rgba(0,0,0,0)', lineWidth: 2, priceFormat: { type: 'volume' } });
    const pts = acc.navHistory.map((p) => ({ time: (Date.parse(p.day + 'T00:00:00Z') / 1000) as UTCTimestamp, value: p.nav }));
    const dedup = [...new Map(pts.map((p) => [p.time, p])).values()].sort((a, b) => a.time - b.time);
    ser.setData(dedup);
    ser.createPriceLine({ price: acc.capital, color: '#888', lineStyle: 2, lineWidth: 1, axisLabelVisible: true, title: 'Vốn' });
    c.timeScale().fitContent();
    return () => c.remove();
  }, [acc.navHistory.length, acc.capital, Math.round(acc.nav / 1e5)]); // eslint-disable-line react-hooks/exhaustive-deps
  const cards: [string, React.ReactNode][] = [
    ['Lãi/lỗ tổng', <b className={pc(acc.pnl)}>{sgn(acc.pnlPct)}{acc.pnlPct.toFixed(2)}%</b>],
    ['Lãi/lỗ đã chốt', <b className={pc(acc.realized)}>{sgn(acc.realized)}{vnd(acc.realized)}</b>],
    ['Tổng phí + thuế', <b>{vnd(acc.fees)}</b>],
    ['Số lệnh khớp', <b>{s.trades}</b>],
    ['Lệnh chốt lãi / lỗ', <b><span className="c-up">{s.wins}</span> / <span className="c-down">{s.losses}</span></b>],
    ['Tỷ lệ thắng', <b className={s.winRate >= 50 ? 'c-up' : 'c-down'}>{s.closed ? `${s.winRate.toFixed(0)}%` : '—'}</b>],
    ['Lãi TB / lệnh thắng', <b className="c-up">{s.wins ? vnd(s.avgWin) : '—'}</b>],
    ['Lỗ TB / lệnh thua', <b className="c-down">{s.losses ? vnd(s.avgLoss) : '—'}</b>],
    ['Lệnh lãi lớn nhất', <b className="c-up">{s.best ? vnd(s.best) : '—'}</b>],
    ['Lệnh lỗ lớn nhất', <b className="c-down">{s.worst ? vnd(s.worst) : '—'}</b>],
    ['Sụt giảm tối đa (MDD)', <b className="c-down">{s.maxDrawdown.toFixed(2)}%</b>],
  ];
  return (
    <div className="perf-wrap">
      <div className="perf-cards">{cards.map(([k, v]) => <div key={k}><span>{k}</span>{v}</div>)}</div>
      <div className="perf-chart"><div className="muted note">Tài sản ròng (NAV) theo ngày — đường xám là vốn ban đầu</div><div ref={el} style={{ height: 240 }} /></div>
      <h4 className="perf-h">🏆 Xếp hạng người chơi</h4>
      <Ranking />
    </div>
  );
}

function Ranking() {
  const [rows, setRows] = useState<{ user: string; pnlPct: number; nav: number; trades: number; since: number }[]>([]);
  useEffect(() => { api<typeof rows>('/paper/leaderboard').then(setRows).catch(() => {}); }, []);
  if (!rows.length) return <div className="muted empty">Chưa có ai giao dịch.</div>;
  return (
    <table className="grid tb">
      <thead><tr><th>#</th><th>Người chơi</th><th>Lãi/lỗ %</th><th>NAV</th><th>Số lệnh khớp</th><th>Bắt đầu</th></tr></thead>
      <tbody>{rows.map((r, i) => (
        <tr key={r.user}><td>{i < 3 ? ['🥇', '🥈', '🥉'][i] : i + 1}</td><td><b>{r.user}</b></td><td className={pc(r.pnlPct)}>{sgn(r.pnlPct)}{r.pnlPct.toFixed(2)}%</td>
          <td>{vnd(r.nav)}</td><td>{r.trades}</td><td>{new Date(r.since).toLocaleDateString('vi-VN')}</td></tr>
      ))}</tbody>
    </table>
  );
}
