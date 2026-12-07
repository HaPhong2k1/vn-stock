import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';

export interface Watchlist { id: string; name: string; syms: string[] }
export interface Sector { id: string; name: string; syms: string[] }

const legacy = (): string[] => { try { return JSON.parse(localStorage.getItem('watch') || '["FPT","VNM","HPG","SSI","MWG","VCB"]'); } catch { return []; } };
const newId = () => 'wl' + Math.random().toString(36).slice(2, 8);

/** Watchlist lưu theo tài khoản (đồng bộ mọi thiết bị) + nhóm ngành có sẵn */
export function useWatchlists() {
  const [lists, setLists] = useState<Watchlist[]>(() => [{ id: 'wl1', name: 'Danh mục của tôi', syms: legacy() }]);
  const [sectors, setSectors] = useState<Sector[]>([]);
  const loaded = useRef(false);
  useEffect(() => {
    api<Watchlist[]>('/me/watchlists').then((l) => {
      if (l.length) setLists(l);
      else api('/me/watchlists', { method: 'PUT', body: { lists } }).catch(() => {}); // lần đầu: chuyển danh mục cũ (trình duyệt) lên tài khoản
      loaded.current = true;
    }).catch(() => { loaded.current = true; });
    api<Sector[]>('/sectors').then(setSectors).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // lưu (gộp các thay đổi liên tiếp)
  useEffect(() => {
    if (!loaded.current) return;
    const t = setTimeout(() => api('/me/watchlists', { method: 'PUT', body: { lists } }).catch(() => {}), 600);
    return () => clearTimeout(t);
  }, [lists]);
  const ops = {
    create: (name: string, syms: string[] = []) => { const id = newId(); setLists((l) => [...l, { id, name: name.slice(0, 40) || `Danh mục ${l.length + 1}`, syms }]); return id; },
    rename: (id: string, name: string) => setLists((l) => l.map((x) => (x.id === id ? { ...x, name: name.slice(0, 40) } : x))),
    remove: (id: string) => setLists((l) => (l.length > 1 ? l.filter((x) => x.id !== id) : l)),
    toggle: (id: string, s: string) => setLists((l) => l.map((x) => (x.id === id ? { ...x, syms: x.syms.includes(s) ? x.syms.filter((y) => y !== s) : [...x.syms, s] } : x))),
    add: (id: string, syms: string[]) => setLists((l) => l.map((x) => (x.id === id ? { ...x, syms: [...new Set([...x.syms, ...syms])] } : x))),
  };
  return { lists, sectors, ops };
}

/** Nút "★ Danh mục ▾" và "🏭 Ngành ▾" trên thanh công cụ bảng giá */
export function WatchMenus({ tab, setTab, lists, sectors, ops }: { tab: string; setTab: (t: string) => void } & ReturnType<typeof useWatchlists>) {
  const [open, setOpen] = useState<'wl' | 'sec' | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const f = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(null); };
    document.addEventListener('mousedown', f); return () => document.removeEventListener('mousedown', f);
  }, [open]);
  const curWl = tab.startsWith('WL:') ? lists.find((l) => l.id === tab.slice(3)) : null;
  const curSec = tab.startsWith('SEC:') ? sectors.find((s) => s.id === tab.slice(4)) : null;
  return (
    <div className="wl-menus" ref={root}>
      <div className="wl-dd">
        <button className={curWl ? 'on' : ''} onClick={() => setOpen(open === 'wl' ? null : 'wl')}>★ {curWl ? curWl.name : 'Danh mục'} ▾</button>
        {open === 'wl' && (
          <div className="wl-pop">
            <div className="wl-pop-h">Danh mục của bạn</div>
            {lists.map((l) => (
              <div key={l.id} className={`wl-item${curWl?.id === l.id ? ' on' : ''}`} onClick={() => { setTab('WL:' + l.id); setOpen(null); }}>
                <span>{l.name}</span><small>{l.syms.length} mã</small>
              </div>
            ))}
            <div className="wl-act">
              <button onClick={() => { const n = prompt('Tên danh mục mới:', ''); if (n !== null) { const id = ops.create(n.trim()); setTab('WL:' + id); setOpen(null); } }}>＋ Tạo danh mục</button>
              {curWl && <button onClick={() => { const n = prompt('Đổi tên danh mục:', curWl.name); if (n) ops.rename(curWl.id, n.trim()); }}>✎ Đổi tên</button>}
              {curWl && lists.length > 1 && <button onClick={() => { if (confirm(`Xoá danh mục "${curWl.name}"?`)) { ops.remove(curWl.id); setTab('WL:' + lists.find((x) => x.id !== curWl.id)!.id); setOpen(null); } }}>🗑 Xoá</button>}
            </div>
          </div>
        )}
      </div>
      <div className="wl-dd">
        <button className={curSec ? 'on' : ''} onClick={() => setOpen(open === 'sec' ? null : 'sec')}>{curSec ? curSec.name : '🏭 Ngành'} ▾</button>
        {open === 'sec' && (
          <div className="wl-pop sec">
            <div className="wl-pop-h">Nhóm ngành</div>
            {sectors.map((g) => (
              <div key={g.id} className={`wl-item${curSec?.id === g.id ? ' on' : ''}`} onClick={() => { setTab('SEC:' + g.id); setOpen(null); }}>
                <span>{g.name}</span><small>{g.syms.length} mã</small>
                <button className="wl-copy" title="Sao chép thành danh mục riêng để tự thêm/bớt mã" onClick={(e) => { e.stopPropagation(); const id = ops.create(g.name.replace(/^\S+\s/, ''), g.syms); setTab('WL:' + id); setOpen(null); }}>⧉</button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Ô thêm mã vào danh mục đang mở (gõ nhiều mã, cách nhau dấu phẩy/cách) */
export function AddToList({ list, valid, onAdd }: { list: Watchlist; valid: Set<string>; onAdd: (syms: string[]) => void }) {
  const [v, setV] = useState('');
  const [msg, setMsg] = useState('');
  const submit = () => {
    const xs = v.toUpperCase().split(/[\s,;]+/).filter(Boolean);
    const ok = xs.filter((x) => valid.has(x)), bad = xs.filter((x) => !valid.has(x));
    if (ok.length) onAdd(ok);
    setMsg(bad.length ? `Không có mã: ${bad.join(', ')}` : ok.length ? `Đã thêm ${ok.join(', ')}` : '');
    setV(''); setTimeout(() => setMsg(''), 3000);
  };
  return (
    <span className="wl-add">
      <input value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} placeholder={`＋ Thêm mã vào "${list.name}" (VD: FPT, HPG)`} />
      {msg && <small className="muted">{msg}</small>}
    </span>
  );
}
