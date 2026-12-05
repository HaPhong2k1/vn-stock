import { useCallback, useEffect, useMemo, useState } from 'react';

import { feed } from './lib/feed';
import { useGlobal } from './lib/hooks';
import { IndexBar } from './components/IndexBar';
import { StatusBar } from './components/StatusBar';
import { PriceBoard } from './components/PriceBoard';
import { StockDetail } from './components/StockDetail';
import { Screener } from './components/Screener';
import { Alerts } from './components/Alerts';
import { Toasts } from './components/Toasts';
import { Admin } from './components/Admin';
import { TradeView } from './components/Trade';
import { Account } from './components/Account';
import type { User } from './lib/api';

// Menu dọc bên trái
const NAV: { k: string; icon: string; label: string; admin?: boolean }[] = [
  { k: 'board', icon: '📊', label: 'Bảng giá' },
  { k: 'screener', icon: '🔎', label: 'Bộ lọc & Tín hiệu' },
  { k: 'trade', icon: '💹', label: 'Giao dịch giả lập' },
  { k: 'alerts', icon: '🔔', label: 'Cảnh báo' },
  { k: 'admin', icon: '👥', label: 'Quản trị', admin: true },
  { k: 'account', icon: '👤', label: 'Tài khoản' },
];

const TABS = ['WATCH', 'VN30', 'PS', 'HOSE', 'HNX30', 'HNX', 'UPCOM'] as const;
const LABEL: Record<string, string> = { PS: 'Phái sinh', WATCH: '★ Danh mục', VN30: 'VN30', HOSE: 'HOSE', HNX30: 'HNX30', HNX: 'HNX', UPCOM: 'UPCOM' };

function loadWatch(): string[] {
  try { return JSON.parse(localStorage.getItem('watch') || '["FPT","VNM","HPG","SSI","MWG","VCB"]'); } catch { return []; }
}

export default function App({ user, onLogout, onUser }: { user: User; onLogout: () => void; onUser: (u: User) => void }) {
  const f = useGlobal();
  const [tab, setTab] = useState<string>(() => { try { return localStorage.getItem('tab') || 'VN30'; } catch { return 'VN30'; } });
  const [watch, setWatch] = useState<string[]>(loadWatch);
  const [q, setQ] = useState('');
  const [pick, setPick] = useState<string | null>(null);
  const [view, setViewRaw] = useState<string>(() => { try { return localStorage.getItem('view') || 'board'; } catch { return 'board'; } });
  const setView = (v: string) => { setViewRaw(v); try { localStorage.setItem('view', v); } catch { /* */ } };
  const [navMini, setNavMini] = useState(() => { try { return localStorage.getItem('navMini') === '1'; } catch { return false; } });
  useEffect(() => { try { localStorage.setItem('navMini', navMini ? '1' : '0'); } catch { /* */ } }, [navMini]);
  const [extraSubs, setExtraSubs] = useState<string[]>([]); // mã cần giá realtime ở màn Giao dịch
  const [wide, setWide] = useState(false);
  const [full, setFull] = useState(false);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('.ss-backdrop')) setFull(false); };
    addEventListener('keydown', k); return () => removeEventListener('keydown', k);
  }, []);
  const [alertSym, setAlertSym] = useState<string | undefined>();
  const watchSet = useMemo(() => new Set(watch), [watch]);

  useEffect(() => { try { localStorage.setItem('watch', JSON.stringify(watch)); localStorage.setItem('tab', tab); } catch { /* ignore */ } }, [watch, tab]);

  const groupsKey = Object.keys(f.groups).join();
  const syms = useMemo(() => {
    const base = tab === 'WATCH' ? watch : tab === 'PS' ? [...(f.groups.PS || [])] : [...(f.groups[tab] || [])].sort();
    const qq = q.trim().toUpperCase();
    return qq ? base.filter((s) => s.includes(qq)) : base;
  }, [tab, watch, q, groupsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Đăng ký realtime cho các mã của tab hiện tại + mã đang xem chi tiết
  useEffect(() => {
    const base = view === 'board' && !full ? syms : []; // toàn màn hình: bảng giá bị che => không cần nhận giá
    feed.subscribe([...base, 'VN30F1M', ...(pick ? [pick] : []), ...(full ? watch : []), ...(view === 'trade' ? extraSubs : [])]); // biểu đồ toàn màn hình: giá danh mục ở bảng phụ // VN30F1M luôn hiển thị trên thanh chỉ số
  }, [syms, pick, view, full, watch, extraSubs]);

  const toggleWatch = useCallback((s: string) => setWatch((w) => (w.includes(s) ? w.filter((x) => x !== s) : [...w, s])), []);

  const allSyms = useMemo(() => new Set(Object.values(f.groups).flat()), [groupsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Chọn mã từ bảng giá / ô tìm kiếm / thẻ VN30F1M => mở thẳng biểu đồ toàn màn hình
  const openFull = useCallback((s: string) => { setPick(s); setFull(true); }, []);
  const onSearchEnter = () => {
    const s = q.trim().toUpperCase();
    if (allSyms.has(s)) { openFull(s); setQ(''); }
  };

  return (
    <div className={`app${full && pick ? ' fs' : ''}`}>
      <header>
        <div className="brand">🌊 Gió Bắt Sóng</div>
        <IndexBar onPick={openFull} />
      </header>
      <div className="layout">
        <aside className={`sidebar${navMini ? ' mini' : ''}`}>
          {NAV.filter((n) => !n.admin || user.role === 'admin').map((n) => (
            <button key={n.k} className={view === n.k ? 'on' : ''} onClick={() => setView(n.k)} title={n.label}><i>{n.icon}</i><span>{n.label}</span></button>
          ))}
          <div className="sb-foot">
            <button onClick={() => setView('account')} title="Tài khoản" className="sb-user"><i>{(user.name || user.username).slice(0, 1).toUpperCase()}</i>
              <span><b>{user.name || user.username}</b><small>{user.role === 'admin' ? '★ Quản trị' : 'Người dùng'}</small></span></button>
            <button onClick={onLogout} title="Đăng xuất"><i>⏏</i><span>Đăng xuất</span></button>
            <button onClick={() => setNavMini((v) => !v)} title={navMini ? 'Mở rộng menu' : 'Thu gọn menu'}><i>{navMini ? '»' : '«'}</i><span>Thu gọn</span></button>
          </div>
        </aside>
        <div className="content">
      {view === 'board' && <nav className="toolbar">
        {TABS.map((t) => (
          <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{LABEL[t]}</button>
        ))}
        <input placeholder="Tìm mã (Enter để xem chi tiết)" value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && onSearchEnter()} />
        <span className="muted count">{syms.length} mã · {tab === 'PS' ? 'Giá: điểm · KL: hợp đồng · cột Room = OI' : 'Giá: nghìn đồng · KL: cổ phiếu'}</span>
      </nav>}
      <main className={pick ? `with-detail${wide ? ' wide' : ''}` : ''}>
        {view === 'board' && <PriceBoard syms={syms} watch={watchSet} onPick={openFull} onToggleWatch={toggleWatch} />}
        {view === 'screener' && <Screener watch={watchSet} onPick={openFull} onQuickAlert={(s) => { setAlertSym(s); setView('alerts'); }} />}
        {view === 'trade' && <TradeView onSubs={setExtraSubs} onOpenChart={openFull} />}
        {view === 'admin' && user.role === 'admin' && <Admin me={user} />}
        {view === 'alerts' && <Alerts initialSym={alertSym} onPick={setPick} />}
        {view === 'account' && <Account user={user} onUser={onUser} onLogout={onLogout} />}
        {pick && <StockDetail key={pick} sym={pick} wide={wide} onWide={() => setWide((w) => !w)} full={full} onFull={() => setFull((v) => !v)} onClose={() => { setPick(null); setFull(false); }} onPick={setPick} watch={watch} />}
      </main>
        </div>
      </div>
      <StatusBar />
      <Toasts />
    </div>
  );
}
