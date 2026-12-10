import crypto from 'node:crypto';

/**
 * Đăng nhập & quản lý người dùng.
 * - Mật khẩu băm scrypt (muối ngẫu nhiên), không lưu mật khẩu gốc.
 * - Phiên đăng nhập: token ngẫu nhiên trong cookie httpOnly; DB chỉ lưu SHA-256 của token.
 * - Tài khoản & phiên lưu trong storage (Postgres nếu có DATABASE_URL) => không mất khi deploy/khởi động lại.
 * - Admin đầu tiên: biến môi trường ADMIN_USER / ADMIN_PASSWORD, hoặc màn "Tạo tài khoản quản trị" khi chưa có ai.
 * - Người dùng tự đăng ký => chờ admin duyệt (trừ khi AUTH_AUTO_APPROVE=1).
 */
export const COOKIE = 'vs_sid';
const SESSION_DAYS = 30;
const USER_RE = /^[a-z0-9._-]{3,32}$/;
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const scrypt = (pw, salt) => new Promise((res, rej) => crypto.scrypt(pw, salt, 64, (e, k) => (e ? rej(e) : res(k.toString('hex')))));
const err = (status, message) => Object.assign(new Error(message), { status });
/** Số điện thoại Việt Nam: 10 số, đầu 03/05/07/08/09 (chấp nhận +84 / 84 / dấu cách, chấm, gạch) => chuẩn hoá về 0xxxxxxxxx */
export function normalizePhone(raw) {
  let p = String(raw || '').replace(/[\s.\-()]/g, '');
  if (p.startsWith('+84')) p = '0' + p.slice(3); else if (/^84\d{9}$/.test(p)) p = '0' + p.slice(2);
  return /^0(3|5|7|8|9)\d{8}$/.test(p) ? p : null;
}

const ROLES = ['admin', 'member', 'user'];
const normRole = (r) => (ROLES.includes(r) ? r : 'user');

export class Auth {
  constructor(storage, log = console) {
    this.storage = storage; this.log = log;
    this.users = new Map();     // username -> user
    this.sessions = new Map();  // sha(token) -> session
    this.fails = new Map();     // ip -> {n, until}
    this.revoked = new Map();   // sha(token) -> lý do phiên bị thu hồi (để báo cho trình duyệt cũ)
    this.autoApprove = process.env.AUTH_AUTO_APPROVE === '1';
  }

  async init() {
    for (const u of await this.storage.usersLoad()) this.users.set(u.username, u);
    for (const s of await this.storage.sessionsLoad()) this.sessions.set(s.id, s);
    // 1 tài khoản = 1 phiên: nếu còn nhiều phiên cũ (từ trước khi áp dụng), chỉ giữ phiên đăng nhập mới nhất
    const newest = new Map();
    for (const s of this.sessions.values()) { const n = newest.get(s.username); if (!n || s.created > n.created) newest.set(s.username, s); }
    for (const s of [...this.sessions.values()]) if (newest.get(s.username) !== s) { this.sessions.delete(s.id); await this.storage.sessionDelete(s.id).catch(() => {}); }
    const au = String(process.env.ADMIN_USER || 'admin').toLowerCase(), ap = process.env.ADMIN_PASSWORD;
    if (ap) {
      const u = this.users.get(au);
      if (!u) { await this.createUser({ username: au, password: ap, role: 'admin', active: true, name: 'Quản trị' }); this.log.info(`[auth] tạo admin "${au}" từ ADMIN_PASSWORD`); }
      else if (u.role !== 'admin' || !u.active) { u.role = 'admin'; u.active = true; await this.storage.userSave(u); }
    }
    this.log.info(`[auth] ${this.users.size} tài khoản, ${this.sessions.size} phiên đăng nhập`);
    setInterval(() => this.persistSeen(), 5 * 60_000).unref();
  }

  get needsSetup() { return this.users.size === 0; }
  publicUser(u) { return u && { username: u.username, name: u.name || '', role: u.role, active: u.active, createdAt: u.createdAt, lastLogin: u.lastLogin || 0, lastSeen: u.lastSeen || 0, note: u.note || '', phone: u.phone || '' }; }

  async createUser({ username, password, role = 'user', active = true, name = '', note = '', phone = '', requirePhone = false }) {
    username = String(username || '').trim().toLowerCase();
    if (!USER_RE.test(username)) throw err(400, 'Tên đăng nhập 3–32 ký tự: chữ thường, số, dấu . _ -');
    if (String(password || '').length < 6) throw err(400, 'Mật khẩu tối thiểu 6 ký tự');
    if (this.users.has(username)) throw err(409, 'Tên đăng nhập đã tồn tại');
    let ph = null;
    if (phone || requirePhone) {
      ph = normalizePhone(phone);
      if (!ph) throw err(400, 'Số điện thoại không hợp lệ (10 số, bắt đầu bằng 03, 05, 07, 08 hoặc 09)');
      if ([...this.users.values()].some((u) => u.phone === ph)) throw err(409, 'Số điện thoại đã được dùng cho tài khoản khác');
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const u = { username, salt, hash: await scrypt(String(password), salt), role: normRole(role), active: !!active,
      name: String(name).slice(0, 60), note: String(note).slice(0, 200), phone: ph || '', createdAt: Date.now(), lastLogin: 0, lastSeen: 0 };
    this.users.set(username, u);
    await this.storage.userSave(u);
    return u;
  }

  async setPassword(username, password) {
    const u = this.users.get(username);
    if (!u) throw err(404, 'Không tìm thấy tài khoản');
    if (String(password || '').length < 6) throw err(400, 'Mật khẩu tối thiểu 6 ký tự');
    u.salt = crypto.randomBytes(16).toString('hex'); u.hash = await scrypt(String(password), u.salt);
    await this.storage.userSave(u);
  }

  /** Chống dò mật khẩu: tối đa 8 lần sai / 15 phút mỗi IP */
  checkRate(ip) {
    const f = this.fails.get(ip);
    if (f && f.until > Date.now() && f.n >= 8) throw err(429, 'Sai quá nhiều lần, thử lại sau 15 phút');
  }
  fail(ip) {
    const f = this.fails.get(ip);
    if (!f || f.until < Date.now()) this.fails.set(ip, { n: 1, until: Date.now() + 15 * 60_000 }); else f.n++;
  }

  async login(username, password, meta = {}) {
    this.checkRate(meta.ip);
    const u = this.users.get(String(username || '').trim().toLowerCase());
    const ok = u && crypto.timingSafeEqual(Buffer.from(await scrypt(String(password || ''), u.salt), 'hex'), Buffer.from(u.hash, 'hex'));
    if (!ok) { this.fail(meta.ip); throw err(401, 'Sai tên đăng nhập hoặc mật khẩu'); }
    if (!u.active) throw err(403, 'Tài khoản đang chờ duyệt hoặc đã bị khoá — liên hệ quản trị viên');
    const token = crypto.randomBytes(32).toString('base64url');
    const s = { id: sha(token), username: u.username, created: Date.now(), expires: Date.now() + SESSION_DAYS * 86400_000,
      lastSeen: Date.now(), ip: meta.ip || '', ua: String(meta.ua || '').slice(0, 160) };
    // 1 tài khoản chỉ 1 phiên đăng nhập: đăng nhập nơi mới => phiên cũ (trình duyệt khác) bị đăng xuất
    for (const x of this.sessions.values()) if (x.username === u.username) this.revoked.set(x.id, 'elsewhere');
    if (this.revoked.size > 5000) this.revoked.delete(this.revoked.keys().next().value);
    await this.logoutUser(u.username);
    this.sessions.set(s.id, s);
    u.lastLogin = Date.now(); u.lastSeen = Date.now();
    await Promise.all([this.storage.sessionSave(s), this.storage.userSave(u)]);
    return { token, user: u };
  }

  /** Phiên từ token cookie (null nếu không hợp lệ / hết hạn / tài khoản bị khoá) */
  resolve(token) {
    if (!token) return null;
    const s = this.sessions.get(sha(token));
    if (!s) return null;
    if (s.expires < Date.now()) { this.sessions.delete(s.id); this.storage.sessionDelete(s.id).catch(() => {}); return null; }
    const u = this.users.get(s.username);
    if (!u || !u.active) return null;
    s.lastSeen = Date.now(); u.lastSeen = Date.now();
    return { session: s, user: u };
  }

  /** Phiên của token này đã bị thu hồi vì tài khoản đăng nhập ở nơi khác? */
  kickedElsewhere(token) { return !!token && this.revoked.get(sha(token)) === 'elsewhere'; }
  async logout(token) { const id = sha(token || ''); this.sessions.delete(id); await this.storage.sessionDelete(id); }
  /** Người dùng còn phiên đăng nhập hợp lệ nào khác không */
  hasSession(username) { for (const s of this.sessions.values()) if (s.username === username && s.expires > Date.now()) return true; return false; }
  async logoutUser(username) {
    for (const [id, s] of this.sessions) if (s.username === username) this.sessions.delete(id);
    await this.storage.sessionsDeleteUser(username);
  }

  async updateUser(username, patch) {
    const u = this.users.get(username);
    if (!u) throw err(404, 'Không tìm thấy tài khoản');
    if (patch.role !== undefined) u.role = normRole(patch.role);
    if (patch.active !== undefined) u.active = !!patch.active;
    if (patch.name !== undefined) u.name = String(patch.name).slice(0, 60);
    if (patch.note !== undefined) u.note = String(patch.note).slice(0, 200);
    if (patch.phone !== undefined) {
      const ph = patch.phone ? normalizePhone(patch.phone) : '';
      if (ph === null) throw err(400, 'Số điện thoại không hợp lệ');
      if (ph && [...this.users.values()].some((x) => x.phone === ph && x.username !== username)) throw err(409, 'Số điện thoại đã được dùng cho tài khoản khác');
      u.phone = ph;
    }
    if (this.adminCount() === 0) { u.role = 'admin'; u.active = true; throw err(400, 'Phải còn ít nhất 1 quản trị viên đang hoạt động'); }
    if (patch.password) await this.setPassword(username, patch.password); else await this.storage.userSave(u);
    if (!u.active) await this.logoutUser(username);
    return u;
  }

  async deleteUser(username) {
    const u = this.users.get(username);
    if (!u) throw err(404, 'Không tìm thấy tài khoản');
    if (u.role === 'admin' && u.active && this.adminCount() <= 1) throw err(400, 'Không thể xoá quản trị viên cuối cùng');
    this.users.delete(username);
    await this.logoutUser(username);
    await this.storage.userDelete(username);
  }

  /** Watchlist của người dùng: [{id, name, syms[]}] (tối đa 20 danh mục × 300 mã) */
  getWatchlists(username) { return this.users.get(username)?.watchlists || []; }
  async setWatchlists(username, lists) {
    const u = this.users.get(username);
    if (!u) throw err(404, 'Không tìm thấy tài khoản');
    if (!Array.isArray(lists)) throw err(400, 'Dữ liệu không hợp lệ');
    u.watchlists = lists.slice(0, 20).map((l, i) => ({
      id: String(l.id || `wl${i}`).slice(0, 24), name: String(l.name || `Danh mục ${i + 1}`).slice(0, 40),
      syms: [...new Set((Array.isArray(l.syms) ? l.syms : []).map((x) => String(x).toUpperCase()).filter((x) => /^[A-Z0-9]{2,12}$/.test(x)))].slice(0, 300),
    }));
    await this.storage.userSave(u);
    return u.watchlists;
  }

  adminCount() { return [...this.users.values()].filter((u) => u.role === 'admin' && u.active).length; }

  /** Ghi "lần hoạt động cuối" xuống DB định kỳ (trong bộ nhớ cập nhật liên tục) */
  async persistSeen() {
    const since = Date.now() - 5 * 60_000;
    for (const u of this.users.values()) if (u.lastSeen > since) await this.storage.userSave(u).catch(() => {});
    for (const s of this.sessions.values()) if (s.lastSeen > since) await this.storage.sessionSave(s).catch(() => {});
  }
}

/** Đọc cookie từ header (không cần thư viện) */
export function readCookie(header, name) {
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return '';
}
