import { useEffect, useState } from 'react';
import { api, type User } from '../lib/api';

type Row = User & { online: boolean; tabs: number; onlineSince: number; ips: string[]; sessions: number };
interface Stats {
  onlineUsers: number; connections: number; users: number; pending: number; activeToday: number;
  server: { cpu: number; loopP99: number; loopMax: number; rssMB: number; heapMB: number; uptimeMin: number; reqPerMin: number; bwMB: number; bwHourMB: number | null; analytics: { perMin: number; msPerMin: number; backlog: number } };
  storage: string; feed: boolean; session: string;
}

const ago = (t: number) => {
  if (!t) return '—';
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'vừa xong';
  if (s < 3600) return `${Math.floor(s / 60)} phút trước`;
  if (s < 86400) return `${Math.floor(s / 3600)} giờ trước`;
  return new Date(t).toLocaleDateString('vi-VN');
};

/** Trang quản trị: ai đang online, duyệt đăng ký, khoá/mở, đổi vai trò, đặt lại mật khẩu, đăng xuất từ xa, tình trạng server */
export function Admin({ me }: { me: User }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [st, setSt] = useState<Stats | null>(null);
  const [err, setErr] = useState('');
  const [nf, setNf] = useState({ username: '', password: '', name: '', role: 'user', phone: '' });
  const [resets, setResets] = useState<{ user: string; name: string; capital: number; note: string; at: number; status: string; curNav: number; capitalNow: number; trades: number; by?: string }[]>([]);
  const load = () => Promise.all([api<Row[]>('/admin/users'), api<Stats>('/admin/stats'), api<typeof resets>('/admin/paper-resets')]).then(([u, s, r]) => { setRows(u); setSt(s); setResets(r); setErr(''); }).catch((e) => setErr(e.message));
  useEffect(() => { load(); const t = setInterval(() => { if (!document.hidden) load(); }, 10_000); return () => clearInterval(t); }, []);

  const act = async (fn: () => Promise<unknown>) => { try { await fn(); await load(); } catch (e: any) { alert(e.message); } };
  const patch = (u: string, body: object) => act(() => api(`/admin/users/${u}`, { method: 'PATCH', body }));
  const resetPw = (u: string) => { const p = prompt(`Mật khẩu mới cho "${u}" (tối thiểu 6 ký tự):`); if (p) patch(u, { password: p }); };
  const create = (e: React.FormEvent) => { e.preventDefault(); act(async () => { await api('/admin/users', { method: 'POST', body: nf }); setNf({ username: '', password: '', name: '', role: 'user', phone: '' }); }); };
  const pending = rows.filter((r) => !r.active && !r.lastLogin);
  const loadCls = (v: number, warn: number, bad: number) => (v >= bad ? 'c-down' : v >= warn ? 'c-ref' : 'c-up');

  return (
    <div className="admin">
      {err && <div className="err">{err}</div>}
      {st && (
        <section className="admin-stats">
          <div className="stat big"><b className="c-up">{st.onlineUsers}</b><span>người đang online</span><small>{st.connections} tab đang mở</small></div>
          <div className="stat"><b>{st.activeToday}</b><span>dùng trong 24 giờ</span></div>
          <div className="stat"><b>{st.users}</b><span>tài khoản</span></div>
          <div className="stat"><b className={st.pending ? 'c-ref' : ''}>{st.pending}</b><span>chờ duyệt / bị khoá</span></div>
          <div className="stat" title="% CPU server dùng trong 30 giây gần nhất (Render miễn phí ≈ 0,1 CPU — trên 60% là quá tải)">
            <b className={loadCls(st.server.cpu, 40, 70)}>{st.server.cpu}%</b><span>CPU server</span></div>
          <div className="stat" title="Độ trễ xử lý của server (p99). Dưới 50 ms là mượt; trên 200 ms người dùng sẽ thấy chậm">
            <b className={loadCls(st.server.loopP99, 50, 200)}>{st.server.loopP99} ms</b><span>độ trễ xử lý</span><small>tối đa {st.server.loopMax} ms</small></div>
          <div className="stat" title="Bộ nhớ server (Render miễn phí giới hạn 512 MB)"><b className={loadCls(st.server.rssMB, 380, 460)}>{st.server.rssMB} MB</b><span>RAM</span><small>heap {st.server.heapMB} MB</small></div>
          <div className="stat"><b>{st.server.reqPerMin}</b><span>yêu cầu / phút</span><small>chạy {Math.floor(st.server.uptimeMin / 60)}h{st.server.uptimeMin % 60}p</small></div>
          <div className="stat" title="Dữ liệu server gửi đi (đã nén) từ lúc khởi động. Render miễn phí giới hạn 5 GB/tháng cho cả workspace — ước tính 1 tháng = tốc độ/giờ × số giờ có người dùng">
            <b className={loadCls(st.server.bwHourMB ?? 0, 30, 100)}>{st.server.bwHourMB != null ? `${st.server.bwHourMB} MB/h` : '…'}</b><span>băng thông gửi đi</span><small>tổng {st.server.bwMB >= 1000 ? `${(st.server.bwMB / 1000).toFixed(2)} GB` : `${st.server.bwMB} MB`} từ lúc khởi động</small></div>
          <div className="stat" title="Số lần tính chỉ báo bộ lọc mỗi phút và tổng thời gian tính"><b>{st.server.analytics.perMin}</b><span>lượt tính chỉ báo/phút</span><small>{st.server.analytics.msPerMin} ms CPU</small></div>
        </section>
      )}

      {resets.some((r) => r.status === 'PENDING') && (
        <section className="card">
          <h3>💰 Yêu cầu cấp lại vốn giao dịch ({resets.filter((r) => r.status === 'PENDING').length})</h3>
          <table className="grid">
            <thead><tr><th>Tài khoản</th><th>Vốn hiện tại</th><th>NAV hiện tại</th><th>Lãi/lỗ</th><th>Số lệnh</th><th>Xin cấp</th><th>Lý do</th><th>Gửi lúc</th><th /></tr></thead>
            <tbody>{resets.filter((r) => r.status === 'PENDING').map((r) => (
              <tr key={r.user}><td><b>{r.user}</b> <span className="muted">{r.name}</span></td><td>{r.capitalNow.toLocaleString('vi-VN')}</td><td>{r.curNav.toLocaleString('vi-VN')}</td>
                <td className={r.curNav >= r.capitalNow ? 'c-up' : 'c-down'}>{(((r.curNav - r.capitalNow) / r.capitalNow) * 100).toFixed(2)}%</td><td>{r.trades}</td>
                <td><b>{r.capital.toLocaleString('vi-VN')}</b></td><td className="muted">{r.note}</td><td>{ago(r.at)}</td>
                <td><div className="row-act"><button className="primary" onClick={() => confirm(`Duyệt: làm lại tài khoản giao dịch của "${r.user}" với vốn ${r.capital.toLocaleString('vi-VN')}đ?`) && act(() => api(`/admin/paper-resets/${r.user}`, { method: 'POST', body: { approve: true } }))}>✓ Duyệt</button>
                  <button onClick={() => act(() => api(`/admin/paper-resets/${r.user}`, { method: 'POST', body: { approve: false } }))}>✕ Từ chối</button></div></td></tr>
            ))}</tbody>
          </table>
        </section>
      )}

      {pending.length > 0 && (
        <section className="card">
          <h3>🕓 Chờ duyệt ({pending.length})</h3>
          <table className="grid">
            <thead><tr><th>Tài khoản</th><th>Họ tên</th><th>Số điện thoại</th><th>Ghi chú</th><th>Đăng ký</th><th /></tr></thead>
            <tbody>{pending.map((r) => (
              <tr key={r.username}><td><b>{r.username}</b></td><td>{r.name}</td><td>{r.phone || '—'}</td><td className="muted">{r.note}</td><td>{ago(r.createdAt)}</td>
                <td><div className="row-act"><button className="primary" onClick={() => patch(r.username, { active: true })}>✓ Duyệt</button>
                  <button onClick={() => confirm(`Từ chối & xoá "${r.username}"?`) && act(() => api(`/admin/users/${r.username}`, { method: 'DELETE' }))}>✕ Từ chối</button></div></td></tr>
            ))}</tbody>
          </table>
        </section>
      )}

      <section className="card">
        <h3>👥 Người dùng ({rows.length})</h3>
        <table className="grid admin-users">
          <thead><tr><th>Trạng thái</th><th>Tài khoản</th><th>Họ tên</th><th>Điện thoại</th><th>Vai trò</th><th>Đăng nhập cuối</th><th>Hoạt động cuối</th><th>Phiên</th><th>IP</th><th /></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.username} className={r.active ? '' : 'off'}>
              <td>{!r.active ? <span className="tag sell">{r.lastLogin ? 'Bị khoá' : 'Chờ duyệt'}</span>
                : r.online ? <span className="tag buy" title={`Online từ ${new Date(r.onlineSince).toLocaleTimeString('vi-VN')}`}>● Online{r.tabs > 1 ? ` · ${r.tabs} tab` : ''}</span>
                  : <span className="muted">○ Offline</span>}</td>
              <td><b>{r.username}</b>{r.username === me.username && <span className="muted"> (bạn)</span>}{r.note && <div className="muted note">{r.note}</div>}</td>
              <td>{r.name}</td>
              <td>{r.phone ? <a href={`tel:${r.phone}`}>{r.phone}</a> : '—'}</td>
              <td><select value={r.role} disabled={r.username === me.username} onChange={(e) => patch(r.username, { role: e.target.value })}>
                <option value="user">Người dùng</option><option value="member">Thành viên</option><option value="admin">Quản trị</option></select></td>
              <td>{ago(r.lastLogin)}</td>
              <td>{r.online ? 'đang dùng' : ago(r.lastSeen)}</td>
              <td>{r.sessions}</td>
              <td className="muted">{r.ips.join(', ')}</td>
              <td><div className="row-act">
                {r.username !== me.username && (r.active
                  ? <button onClick={() => confirm(`Khoá "${r.username}"? Người này sẽ bị đăng xuất ngay.`) && patch(r.username, { active: false })}>🔒 Khoá</button>
                  : <button className="primary" onClick={() => patch(r.username, { active: true })}>🔓 Mở</button>)}
                <button onClick={() => resetPw(r.username)}>🔑 Mật khẩu</button>
                {r.username !== me.username && r.sessions > 0 && <button onClick={() => act(() => api(`/admin/users/${r.username}/logout`, { method: 'POST' }))} title="Đăng xuất khỏi mọi thiết bị">⏏ Đăng xuất</button>}
                {r.username !== me.username && <button onClick={() => confirm(`Xoá tài khoản "${r.username}"? Cảnh báo giá của người này vẫn còn trong DB nhưng không ai xem được.`) && act(() => api(`/admin/users/${r.username}`, { method: 'DELETE' }))}>🗑</button>}
              </div></td>
            </tr>
          ))}</tbody>
        </table>
      </section>

      <section className="card">
        <h3>➕ Tạo tài khoản</h3>
        <form className="aform" onSubmit={create}>
          <label>Tên đăng nhập <input value={nf.username} onChange={(e) => setNf({ ...nf, username: e.target.value })} required placeholder="vd: an.nguyen" /></label>
          <label>Mật khẩu <input value={nf.password} onChange={(e) => setNf({ ...nf, password: e.target.value })} required minLength={6} /></label>
          <label>Họ tên <input value={nf.name} onChange={(e) => setNf({ ...nf, name: e.target.value })} /></label>
          <label>Số điện thoại <input value={nf.phone} onChange={(e) => setNf({ ...nf, phone: e.target.value })} placeholder="không bắt buộc" /></label>
          <label>Vai trò <select value={nf.role} onChange={(e) => setNf({ ...nf, role: e.target.value })}><option value="user">Người dùng</option><option value="member">Thành viên</option><option value="admin">Quản trị</option></select></label>
          <button className="primary">Tạo</button>
        </form>
        <div className="muted note">Người dùng cũng có thể tự đăng ký ở màn đăng nhập — tài khoản tự đăng ký cần bạn bấm "Duyệt" ở trên.</div>
      </section>
    </div>
  );
}
