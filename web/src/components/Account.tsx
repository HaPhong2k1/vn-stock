import { useState } from 'react';
import { api, type User } from '../lib/api';

/** Trang thông tin tài khoản: sửa họ tên, đổi mật khẩu, đăng xuất */
export function Account({ user, onUser, onLogout }: { user: User; onUser: (u: User) => void; onLogout: () => void }) {
  const [name, setName] = useState(user.name);
  const [phone, setPhone] = useState(user.phone || '');
  const [pw, setPw] = useState({ old: '', password: '', password2: '' });
  const [msg, setMsg] = useState<{ k: string; ok?: string; err?: string }>({ k: '' });
  const saveName = async (e: React.FormEvent) => {
    e.preventDefault();
    try { onUser(await api<User>('/auth/me', { method: 'PATCH', body: { name, phone } })); setMsg({ k: 'name', ok: 'Đã lưu thông tin' }); } catch (er: any) { setMsg({ k: 'name', err: er.message }); }
  };
  const savePw = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pw.password !== pw.password2) { setMsg({ k: 'pw', err: 'Mật khẩu nhập lại không khớp' }); return; }
    try { await api('/auth/password', { method: 'POST', body: pw }); setPw({ old: '', password: '', password2: '' }); setMsg({ k: 'pw', ok: 'Đã đổi mật khẩu' }); } catch (er: any) { setMsg({ k: 'pw', err: er.message }); }
  };
  const m = (k: string) => (msg.k === k ? (msg.err ? <div className="login-msg bad">{msg.err}</div> : msg.ok ? <div className="login-msg good">{msg.ok}</div> : null) : null);
  return (
    <div className="page account">
      <section className="card acc-head">
        <div className="acc-avatar">{(user.name || user.username).slice(0, 1).toUpperCase()}</div>
        <div>
          <h2>{user.name || user.username}</h2>
          <div className="muted">@{user.username} · {user.role === 'admin' ? '★ Quản trị viên' : user.role === 'member' ? '◆ Thành viên' : 'Người dùng'} · tham gia {new Date(user.createdAt).toLocaleDateString('vi-VN')}</div>
          <div className="muted">Đăng nhập gần nhất: {user.lastLogin ? new Date(user.lastLogin).toLocaleString('vi-VN') : '—'}</div>
        </div>
        <button className="acc-logout" onClick={onLogout}>⏏ Đăng xuất</button>
      </section>
      <div className="acc-grid">
        <form className="card acc-form" onSubmit={saveName}>
          <h3>Thông tin cá nhân</h3>
          <label>Tên đăng nhập<input value={user.username} disabled /></label>
          <label>Họ tên hiển thị<input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} /></label>
          <label>Số điện thoại<input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="VD: 0912345678" /></label>
          {m('name')}
          <button className="primary">Lưu thay đổi</button>
        </form>
        <form className="card acc-form" onSubmit={savePw}>
          <h3>Đổi mật khẩu</h3>
          <label>Mật khẩu hiện tại<input type="password" autoComplete="current-password" value={pw.old} onChange={(e) => setPw({ ...pw, old: e.target.value })} required /></label>
          <label>Mật khẩu mới<input type="password" autoComplete="new-password" minLength={6} value={pw.password} onChange={(e) => setPw({ ...pw, password: e.target.value })} required /></label>
          <label>Nhập lại mật khẩu mới<input type="password" autoComplete="new-password" value={pw.password2} onChange={(e) => setPw({ ...pw, password2: e.target.value })} required /></label>
          {m('pw')}
          <button className="primary">Đổi mật khẩu</button>
        </form>
      </div>
    </div>
  );
}
