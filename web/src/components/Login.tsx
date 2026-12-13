import { useEffect, useState } from 'react';
import App from '../App';
import { feed } from '../lib/feed';
import { normPhone, markKicked, authRequired, type User } from '../lib/api';
import { setMeRole, setFeatures } from '../lib/me';

type Me = { user: User } | { setup: boolean } | null;

/** Cổng vào: kiểm tra phiên đăng nhập → App, hoặc màn đăng nhập / tạo quản trị viên lần đầu */
export function Root() {
  const [me, setMe] = useState<Me>(null);
  const check = () => fetch('/api/auth/me').then(async (r) => {
    const j = await r.json().catch(() => ({}));
    if (!r.ok && j.elsewhere) markKicked();
    if (r.ok) setFeatures(j.features);
    setMe(r.ok ? { user: j.user } : { setup: !!j.setup });
  }).catch(() => setMe({ setup: false }));
  useEffect(() => { check(); }, []);
  useEffect(() => {
    // API trả 401 / websocket bị đóng 4401 => về màn đăng nhập
    const f = () => { feed.disconnect(); setMe((m) => (m && 'user' in m ? { setup: false } : m)); };
    addEventListener('auth-required', f);
    return () => removeEventListener('auth-required', f);
  }, []);
  const user = me && 'user' in me ? me.user : null;
  setMeRole(user?.role);
  useEffect(() => { if (user) feed.connect(); }, [user]);
  // Kiểm tra phiên định kỳ & khi quay lại tab: đăng nhập ở trình duyệt khác => về màn đăng nhập
  useEffect(() => {
    if (!user) return;
    const ping = () => fetch('/api/auth/me').then(async (r) => {
      if (r.status !== 401) return;
      const j = await r.json().catch(() => ({}));
      if (j.elsewhere) markKicked();
      authRequired();
    }).catch(() => {});
    const onVis = () => { if (document.visibilityState === 'visible') ping(); };
    const t = setInterval(() => { if (!document.hidden) ping(); }, 30_000);
    addEventListener('focus', ping); document.addEventListener('visibilitychange', onVis);
    return () => { clearInterval(t); removeEventListener('focus', ping); document.removeEventListener('visibilitychange', onVis); };
  }, [user]);

  if (!me) return <div className="login-wrap"><div className="login-card muted">Đang tải…</div></div>;
  if (user) return <App user={user} onUser={(u) => setMe({ user: u })} onLogout={async () => { await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {}); feed.disconnect(); setMe({ setup: false }); }} />;
  return <Login setup={'setup' in me && me.setup} onDone={(u) => setMe({ user: u })} />;
}

function Login({ setup, onDone }: { setup: boolean; onDone: (u: User) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [f, setF] = useState({ username: '', password: '', password2: '', name: '', note: '', phone: '' });
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>(() => {
    let k = false; try { k = !!sessionStorage.getItem('kicked'); sessionStorage.removeItem('kicked'); } catch {}
    return k ? { err: 'Tài khoản của bạn vừa đăng nhập ở thiết bị/trình duyệt khác nên phiên này đã bị đăng xuất. Mỗi tài khoản chỉ được đăng nhập ở một nơi.' } : {};
  });
  const [busy, setBusy] = useState(false);
  const isReg = setup || mode === 'register';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReg && f.name.trim().length < 2) { setMsg({ err: 'Vui lòng nhập Họ tên' }); return; }
    if (isReg && f.password !== f.password2) { setMsg({ err: 'Mật khẩu nhập lại không khớp' }); return; }
    if (mode === 'register' && !setup && !normPhone(f.phone)) { setMsg({ err: 'Số điện thoại không hợp lệ: cần 10 số, bắt đầu bằng 03, 05, 07, 08 hoặc 09' }); return; }
    setBusy(true); setMsg({});
    try {
      const url = setup ? '/api/auth/setup' : mode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(f) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `Lỗi ${r.status}`);
      if (j.user) { setFeatures(j.features); onDone(j.user); }
      else if (j.pending) { setMsg({ ok: 'Đã gửi đăng ký. Tài khoản sẽ dùng được sau khi quản trị viên duyệt.' }); setMode('login'); setF({ ...f, password: '', password2: '' }); }
      else { setMsg({ ok: 'Đăng ký thành công, hãy đăng nhập.' }); setMode('login'); }
    } catch (err: any) { setMsg({ err: err.message }); }
    setBusy(false);
  };
  const inp = (k: keyof typeof f, label: string, type = 'text', extra: Record<string, any> = {}) => (
    <label>{label}{isReg && extra.required && <span className="req"> *</span>}<input type={type} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...extra} /></label>
  );
  return (
    <div className="login-wrap">
      <form className="login-card" onSubmit={submit}>
        <div className="login-brand"><span>SSI Hoàn Kiếm</span></div>
        {setup ? <>
          <h2>Tạo tài khoản quản trị</h2>
          <p className="muted note">Hệ thống chưa có tài khoản nào. Tài khoản tạo ở đây là <b>quản trị viên</b> — dùng để duyệt / khoá người dùng khác.</p>
        </> : (
          <div className="login-tabs">
            <button type="button" className={mode === 'login' ? 'on' : ''} onClick={() => { setMode('login'); setMsg({}); }}>Đăng nhập</button>
            <button type="button" className={mode === 'register' ? 'on' : ''} onClick={() => { setMode('register'); setMsg({}); }}>Đăng ký</button>
          </div>
        )}
        {inp('username', 'Tên đăng nhập', 'text', { autoComplete: 'username', autoFocus: true, required: true, placeholder: 'vd: phong.ha' })}
        {inp('password', 'Mật khẩu', 'password', { autoComplete: isReg ? 'new-password' : 'current-password', required: true, minLength: isReg ? 6 : undefined })}
        {isReg && inp('password2', 'Nhập lại mật khẩu', 'password', { autoComplete: 'new-password', required: true })}
        {isReg && inp('name', 'Họ tên', 'text', { maxLength: 60, required: true, minLength: 2, autoComplete: 'name', placeholder: 'vd: Nguyễn Văn An' })}
        {mode === 'register' && !setup && (
          <label>Số điện thoại <span className="req">*</span><input type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} required placeholder="VD: 0912 345 678" autoComplete="tel" inputMode="tel"
            className={f.phone && !normPhone(f.phone) ? 'bad' : ''} />{f.phone && !normPhone(f.phone) && <small className="c-down">Cần 10 số, đầu 03/05/07/08/09</small>}</label>
        )}
        {mode === 'register' && !setup && inp('note', 'Ghi chú cho quản trị viên (lý do, nơi biết đến…)', 'text', { maxLength: 200 })}
        {msg.err && <div className="login-msg bad">{msg.err}</div>}
        {msg.ok && <div className="login-msg good">{msg.ok}</div>}
        <button className="primary" disabled={busy}>{busy ? 'Đang xử lý…' : setup ? 'Tạo quản trị viên & vào web' : mode === 'login' ? 'Đăng nhập' : 'Gửi đăng ký'}</button>
        {mode === 'register' && !setup && <p className="muted note">Tài khoản mới cần quản trị viên duyệt trước khi dùng.</p>}
      </form>
    </div>
  );
}
