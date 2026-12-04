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
import { api, type User } from './lib/api';

const VIEWS = [['board', '📊 Bảng giá'], ['screener', '🔎 Bộ lọc & Tín hiệu'], ['alerts', '🔔 Cảnh báo']] as const;

const TABS = ['WATCH', 'VN30', 'PS', 'HOSE', 'HNX30', 'HNX', 'UPCOM'] as const;
const LABEL: Record<string, string> = { PS: 'Phái sinh', WATCH: '★ Danh mục', VN30: 'VN30', HOSE: 'HOSE', HNX30: 'HNX30', HNX: 'HNX', UPCOM: 'UPCOM' };

function loadWatch(): string[] {
  try { return JSON.parse(localStorage.getItem('watch') || '["FPT","VNM","HPG","SSI","MWG","VCB"]'); } catch { return []; }
}

export default function App({ user, onLogout }: { user: User; onLogout: () => void }) {
  const f = useGlobal();
  const [tab, setTab] = useState<string>(() => { try { return localStorage.getItem('tab') || 'VN30'; } catch { return 'VN30'; } });
  const [watch, setWatch] = useState<string[]>(loadWatch);
  const [q, setQ] = useState('');
  const [pick, setPick] = useState<string | null>(null);
  const [view, setView] = useState<string>('board');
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
    feed.subscribe([...base, 'VN30F1M', ...(pick ? [pick] : []), ...(full ? watch : [])]); // biểu đồ toàn màn hình: giá danh mục ở bảng phụ // VN30F1M luôn hiển thị trên thanh chỉ số
  }, [syms, pick, view, full, watch]);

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
        <div className="brand">📈 VN Stock <small>Realtime</small></div>
        <div className="views">
          {VIEWS.map(([k, l]) => <button key={k} className={view === k ? 'on' : ''} onClick={() => setView(k)}>{l}</button>)}
          {user.role === 'admin' && <button className={view === 'admin' ? 'on' : ''} onClick={() => setView('admin')}>👥 Quản trị</button>}
          <UserMenu user={user} onLogout={onLogout} />
        </div>
        <IndexBar onPick={openFull} />
      </header>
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
        {view === 'admin' && user.role === 'admin' && <Admin me={user} />}
        {view === 'alerts' && <Alerts initialSym={alertSym} onPick={setPick} />}
        {pick && <StockDetail key={pick} sym={pick} wide={wide} onWide={() => setWide((w) => !w)} full={full} onFull={() => setFull((v) => !v)} onClose={() => { setPick(null); setFull(false); }} onPick={setPick} watch={watch} />}
      </main>
      <StatusBar />
      <Toasts />
    </div>
  );
}

/** Menu tài khoản: tên, đổi mật khẩu, đăng xuất */
function UserMenu({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [open, setOpen] = useState<{ top: number; left: number } | null>(null); // menu nổi (fixed) để không bị header cắt
  const changePw = async () => {
    const old = prompt('Mật khẩu hiện tại:'); if (!old) return;
    const pw = prompt('Mật khẩu mới (tối thiểu 6 ký tự):'); if (!pw) return;
    if (prompt('Nhập lại mật khẩu mới:') !== pw) { alert('Mật khẩu nhập lại không khớp'); return; }
    try { await api('/auth/password', { method: 'POST', body: { old, password: pw } }); alert('Đã đổi mật khẩu'); } catch (e: any) { alert(e.message); }
  };
  return (
    <div className="user-menu">
      <button onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setOpen((v) => (v ? null : { top: r.bottom + 4, left: Math.min(r.left, innerWidth - 220) })); }} title={user.username}>👤 {user.name || user.username}{user.role === 'admin' ? ' ★' : ''} ▾</button>
      {open && (
        <div className="user-pop" style={{ top: open.top, left: open.left }} onMouseLeave={() => setOpen(null)}>
          <div className="muted">{user.username} · {user.role === 'admin' ? 'Quản trị viên' : 'Người dùng'}</div>
          <button onClick={() => { setOpen(null); changePw(); }}>🔑 Đổi mật khẩu</button>
          <button onClick={() => { setOpen(null); onLogout(); }}>⏏ Đăng xuất</button>
        </div>
      )}
    </div>
  );
}
