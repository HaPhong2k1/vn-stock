import { useCallback, useEffect, useMemo, useState } from 'react';

import { feed } from './lib/feed';
import { useGlobal } from './lib/hooks';
import { IndexBar } from './components/IndexBar';
import { StatusBar } from './components/StatusBar';
import { PriceBoard } from './components/PriceBoard';
import { StockDetail } from './components/StockDetail';
import { MarketInfo } from './components/MarketInfo';
import { ROLE_VN } from './lib/me';
import { Screener } from './components/Screener';
import { Alerts } from './components/Alerts';
import { Toasts } from './components/Toasts';
import { Admin } from './components/Admin';
import { TradeView } from './components/Trade';
import { Account } from './components/Account';
import { useWatchlists, WatchMenus, AddToList } from './components/Watchlists';
import type { User } from './lib/api';
import { startNotices, useNotices } from './lib/notices';

// Menu dọc bên trái
const NAV: { k: string; icon: string; label: string; admin?: boolean; pro?: boolean }[] = [
  { k: 'board', icon: '📊', label: 'Bảng giá' },
  { k: 'market', icon: '🌐', label: 'Thông tin thị trường' },
  { k: 'screener', icon: '🔎', label: 'Bộ lọc & Tín hiệu', pro: true },
  { k: 'trade', icon: '💹', label: 'Giao dịch' },
  { k: 'alerts', icon: '🔔', label: 'Cảnh báo' },
  { k: 'admin', icon: '👥', label: 'Quản trị', admin: true },
  { k: 'account', icon: '👤', label: 'Tài khoản' },
];

const TABS = ['VN30', 'PS', 'HOSE', 'HNX30', 'HNX', 'UPCOM'] as const;
const LABEL: Record<string, string> = { PS: 'Phái sinh', WATCH: '★ Danh mục', VN30: 'VN30', HOSE: 'HOSE', HNX30: 'HNX30', HNX: 'HNX', UPCOM: 'UPCOM' };


export default function App({ user, onLogout, onUser }: { user: User; onLogout: () => void; onUser: (u: User) => void }) {
  const f = useGlobal();
  useEffect(() => startNotices(user.username), [user.username]);
  const notices = useNotices();
  const [tab, setTab] = useState<string>(() => { try { return localStorage.getItem('tab') || 'VN30'; } catch { return 'VN30'; } });
  // Watchlist (nhiều danh mục, lưu theo tài khoản) + nhóm ngành
  const wl = useWatchlists();
  const curWl = tab.startsWith('WL:') ? wl.lists.find((l) => l.id === tab.slice(3)) : undefined;
  const starList = curWl || wl.lists[0]; // nút ★ trên bảng giá thêm/bớt mã vào danh mục đang mở (hoặc danh mục đầu tiên)
  const watch = starList?.syms || [];
  useEffect(() => { if (tab === 'WATCH' && wl.lists[0]) setTab('WL:' + wl.lists[0].id); else if (tab.startsWith('WL:') && !curWl && wl.lists[0]) setTab('WL:' + wl.lists[0].id); }, [tab, wl.lists]); // eslint-disable-line react-hooks/exhaustive-deps
  const [q, setQ] = useState('');
  const [pick, setPick] = useState<string | null>(null);
  const pro = user.role === 'admin' || user.role === 'member'; // quản trị viên + thành viên
  const [view, setViewRaw] = useState<string>(() => { let v = 'board'; try { v = localStorage.getItem('view') || 'board'; } catch { /* */ } return v === 'screener' && !pro ? 'board' : v; });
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

  useEffect(() => { try { localStorage.setItem('tab', tab); } catch { /* ignore */ } }, [tab]);

  const groupsKey = Object.keys(f.groups).join();
  const syms = useMemo(() => {
    const sec = tab.startsWith('SEC:') ? wl.sectors.find((g) => g.id === tab.slice(4)) : null;
    const base = curWl ? curWl.syms : sec ? sec.syms : tab === 'PS' ? [...(f.groups.PS || [])] : [...(f.groups[tab] || [])].sort();
    const qq = q.trim().toUpperCase();
    return qq ? base.filter((s) => s.includes(qq)) : base;
  }, [tab, curWl, wl.sectors, q, groupsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Đăng ký realtime cho các mã của tab hiện tại + mã đang xem chi tiết
  useEffect(() => {
    const base = view === 'board' && !full ? syms : []; // toàn màn hình: bảng giá bị che => không cần nhận giá
    feed.subscribe([...base, 'VN30F1M', ...(pick ? [pick] : []), ...(full ? watch : []), ...(view === 'trade' ? extraSubs : [])]); // biểu đồ toàn màn hình: giá danh mục ở bảng phụ // VN30F1M luôn hiển thị trên thanh chỉ số
  }, [syms, pick, view, full, watch, extraSubs]);

  const starId = starList?.id;
  const toggleWatch = useCallback((s: string) => { if (starId) wl.ops.toggle(starId, s); }, [starId]); // eslint-disable-line react-hooks/exhaustive-deps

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
        <div className="brand"><span>SSI Hoàn Kiếm</span></div>
        <IndexBar onPick={openFull} />
      </header>
      <div className="layout">
        <aside className={`sidebar${navMini ? ' mini' : ''}`}>
          {NAV.filter((n) => (!n.admin || user.role === 'admin') && (!n.pro || pro)).map((n) => (
            <button key={n.k} className={view === n.k ? 'on' : ''} onClick={() => setView(n.k)} title={n.k === 'alerts' && notices.unread ? `${n.label} · ${notices.unread} thông báo mới` : n.label}>
              <i>{n.icon}{n.k === 'alerts' && notices.unread > 0 && <b className="nb-badge">{notices.unread > 99 ? '99+' : notices.unread}</b>}</i><span>{n.label}</span></button>
          ))}
          <div className="sb-foot">
            <button onClick={() => setView('account')} title="Tài khoản" className="sb-user"><i>{(user.name || user.username).slice(0, 1).toUpperCase()}</i>
              <span><b>{user.name || user.username}</b><small>{ROLE_VN[user.role] || 'Người dùng'}</small></span></button>
            <button onClick={onLogout} title="Đăng xuất"><i>⏏</i><span>Đăng xuất</span></button>
            <button onClick={() => setNavMini((v) => !v)} title={navMini ? 'Mở rộng menu' : 'Thu gọn menu'}><i>{navMini ? '»' : '«'}</i><span>Thu gọn</span></button>
          </div>
        </aside>
        <div className="content">
      {view === 'board' && <nav className="toolbar">
        <WatchMenus tab={tab} setTab={setTab} {...wl} />
        {TABS.map((t) => (
          <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{LABEL[t]}</button>
        ))}
        {curWl && <AddToList list={curWl} valid={allSyms} onAdd={(xs) => wl.ops.add(curWl.id, xs)} />}
        <input placeholder="Tìm mã (Enter để xem chi tiết)" value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && onSearchEnter()} />
        <span className="muted count">{syms.length} mã · {tab === 'PS' ? 'Giá: điểm · KL: hợp đồng · cột Room = OI' : 'Giá: nghìn đồng · KL: cổ phiếu'}</span>
      </nav>}
      <main className={pick ? `with-detail${wide ? ' wide' : ''}` : ''}>
        {view === 'board' && <PriceBoard syms={syms} watch={watchSet} onPick={openFull} onToggleWatch={toggleWatch} />}
        {view === 'screener' && pro && <Screener watch={watchSet} onPick={openFull} onQuickAlert={(s) => { setAlertSym(s); setView('alerts'); }} />}
        {view === 'market' && <MarketInfo onPick={openFull} />}
        {view === 'trade' && <TradeView onSubs={setExtraSubs} onOpenChart={openFull} isAdmin={user.role === 'admin'} />}
        {view === 'admin' && user.role === 'admin' && <Admin me={user} />}
        {view === 'alerts' && <Alerts initialSym={alertSym} onPick={setPick} onGo={setView} />}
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
