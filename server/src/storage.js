import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Lưu trữ cảnh báo bền vững.
 * - Có DATABASE_URL (Postgres, VD Neon miễn phí) => lưu vào DB, không mất khi server khởi động lại/deploy.
 * - Không có => lưu file JSON (chỉ phù hợp chạy trên máy cá nhân).
 */
/**
 * Làm sạch chuỗi kết nối hay bị dán sai: cả lệnh `psql '...'`, dấu nháy, "DATABASE_URL=", khoảng trắng/xuống dòng.
 * Trả về null nếu không phải postgres://... hợp lệ.
 */
export function cleanDbUrl(raw) {
  let u = String(raw || '').trim();
  const m = u.match(/postgres(?:ql)?:\/\/[^\s'"`]+/i);
  if (!m) return null;
  u = m[0];
  try {
    const x = new URL(u);
    if (!x.hostname) return null;
    x.searchParams.delete('channel_binding'); // thư viện pg không cần tham số này của Neon
    // pg hiện coi require = verify-full; ghi rõ để khỏi cảnh báo SECURITY WARNING trong log
    if (['require', 'prefer', 'verify-ca'].includes(x.searchParams.get('sslmode') || '')) x.searchParams.set('sslmode', 'verify-full');
    return x.toString();
  } catch { return null; }
}
/** Che mật khẩu khi ghi log */
export const maskDbUrl = (u) => String(u).replace(/(\/\/[^:/@]+:)[^@]*@/, '$1***@');

export async function createStorage(log = console) {
  const raw = process.env.DATABASE_URL;
  let s = null;
  if (raw && raw.trim()) {
    const url = cleanDbUrl(raw);
    if (!url) {
      log.error('[storage] DATABASE_URL KHÔNG HỢP LỆ (phải có dạng postgresql://user:matkhau@host/dbname?sslmode=require). Tạm dùng file JSON.');
    } else {
      try {
        s = new PgStorage(url, log);
        await s.init();
      } catch (e) {
        const hint = e.code === '25006' ? ' => Chuỗi kết nối đang ở chế độ CHỈ ĐỌC (read replica / role chỉ đọc). Trong Neon > Connect hãy chọn Compute "Primary" (không phải Read replica) và role owner (VD neondb_owner).'
          : e.code === '28P01' ? ' => Sai mật khẩu/role.' : e.code === '3D000' ? ' => Sai tên database.' : '';
        log.error(`[storage] KHÔNG KẾT NỐI ĐƯỢC Postgres (${maskDbUrl(url)}): ${e.message}.${hint} Tạm dùng file JSON — server vẫn chạy.`);
        try { await s?.pool?.end(); } catch { /* */ }
        s = null;
        storageError = e.message;
      }
    }
    if (!s) storageError ||= 'DATABASE_URL không hợp lệ';
  }
  if (!s) { s = new FileStorage(log); await s.init(); }
  s.error = storageError;
  log.info(`[storage] dùng ${s.kind}`);
  if (!raw && process.env.RENDER) log.warn('[storage] CHƯA có DATABASE_URL: cảnh báo đang lưu tạm, sẽ MẤT khi server khởi động lại/deploy. Thêm DATABASE_URL (Postgres, VD Neon) trong Render > Environment.');
  return s;
}
let storageError = null;

class FileStorage {
  kind = 'file JSON';
  constructor(log) {
    this.log = log;
    this.file = process.env.ALERTS_FILE || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data/alerts.json');
    this.data = { alerts: [], history: [] };
  }
  async init() { try { this.data = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { /* trống */ } }
  flush() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    this.data.history = this.data.history.slice(0, 1000);
    fs.writeFileSync(this.file, JSON.stringify(this.data));
  }
  async loadAlerts() { return this.data.alerts || []; }
  async loadHistory() { return this.data.history || []; }
  async upsertAlert(a) {
    const i = this.data.alerts.findIndex((x) => x.id === a.id);
    if (i >= 0) this.data.alerts[i] = a; else this.data.alerts.push(a);
    this.flush();
  }
  async deleteAlert(id) { this.data.alerts = this.data.alerts.filter((x) => x.id !== id); this.flush(); }
  async insertEvent(ev) { this.data.history.unshift(ev); this.flush(); }

  // ---- Footprint: kind 'D' = hồ sơ ngày, 'M' = nến phút của 1 ngày (VN30F)
  fpFile() { return path.join(path.dirname(this.file), 'footprint.json'); }
  fpLoad() {
    if (!this.fp) { try { this.fp = JSON.parse(fs.readFileSync(this.fpFile(), 'utf8')); } catch { this.fp = {}; } }
    return this.fp;
  }
  async fpSave(sym, kind, day, data) {
    const fp = this.fpLoad();
    fp[`${sym}|${kind}|${day}`] = data;
    fs.mkdirSync(path.dirname(this.fpFile()), { recursive: true });
    fs.writeFileSync(this.fpFile(), JSON.stringify(fp));
  }
  async fpGet(sym, kind, fromDay) {
    const fp = this.fpLoad(), out = [];
    for (const [k, v] of Object.entries(fp)) {
      const [s, kd, day] = k.split('|');
      if (s === sym && kd === kind && day >= fromDay) out.push({ day, data: v });
    }
    return out.sort((a, b) => a.day.localeCompare(b.day));
  }
  async fpHas(sym, kind, day) { return `${sym}|${kind}|${day}` in this.fpLoad(); }

  // ---- Tài khoản & phiên đăng nhập
  async usersLoad() { return this.data.users || []; }
  async userSave(u) { const l = (this.data.users ||= []); const i = l.findIndex((x) => x.username === u.username); if (i >= 0) l[i] = u; else l.push(u); this.flush(); }
  async userDelete(username) { this.data.users = (this.data.users || []).filter((x) => x.username !== username); this.flush(); }
  async sessionsLoad() { return (this.data.sessions || []).filter((x) => x.expires > Date.now()); }
  async sessionSave(sess) { const l = (this.data.sessions ||= []); const i = l.findIndex((x) => x.id === sess.id); if (i >= 0) l[i] = sess; else l.push(sess); this.flush(); }
  async sessionDelete(id) { this.data.sessions = (this.data.sessions || []).filter((x) => x.id !== id); this.flush(); }
  async sessionsDeleteUser(username) { this.data.sessions = (this.data.sessions || []).filter((x) => x.username !== username); this.flush(); }

  // ---- Giao dịch giả lập (file riêng)
  paperFile() { return path.join(path.dirname(this.file), 'paper.json'); }
  async paperLoadAll() { try { return Object.values(JSON.parse(fs.readFileSync(this.paperFile(), 'utf8'))); } catch { return []; } }
  async paperSave(acc) {
    let all = {}; try { all = JSON.parse(fs.readFileSync(this.paperFile(), 'utf8')); } catch { /* mới */ }
    all[acc.username] = acc;
    fs.mkdirSync(path.dirname(this.paperFile()), { recursive: true });
    fs.writeFileSync(this.paperFile(), JSON.stringify(all));
  }
}

class PgStorage {
  kind = 'PostgreSQL';
  constructor(url, log) { this.url = url; this.log = log; }
  async init() {
    const { default: pg } = await import('pg');
    const local = /localhost|127\.0\.0\.1|\/tmp|host=\//.test(this.url);
    this.pool = new pg.Pool({
      connectionString: this.url, max: 5, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 15_000,
      ssl: local ? false : { rejectUnauthorized: false },
    });
    this.pool.on('error', (e) => this.log.warn('[storage] pg', e.message));
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS alerts (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, data JSONB NOT NULL, updated_at TIMESTAMPTZ DEFAULT now());
      CREATE INDEX IF NOT EXISTS alerts_owner ON alerts(owner);
      CREATE TABLE IF NOT EXISTS alert_events (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, at BIGINT NOT NULL, data JSONB NOT NULL);
      CREATE INDEX IF NOT EXISTS alert_events_owner_at ON alert_events(owner, at DESC);
      CREATE TABLE IF NOT EXISTS footprint (
        sym TEXT NOT NULL, kind TEXT NOT NULL, day TEXT NOT NULL, data JSONB NOT NULL, PRIMARY KEY (sym, kind, day));
      CREATE TABLE IF NOT EXISTS app_users (username TEXT PRIMARY KEY, data JSONB NOT NULL);
      CREATE TABLE IF NOT EXISTS paper_accounts (username TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ DEFAULT now());
      CREATE TABLE IF NOT EXISTS app_sessions (id TEXT PRIMARY KEY, username TEXT NOT NULL, expires BIGINT NOT NULL, data JSONB NOT NULL);`);
  }
  async loadAlerts() { return (await this.pool.query('SELECT data FROM alerts')).rows.map((r) => r.data); }
  async loadHistory() {
    // 200 lần báo gần nhất của mỗi người dùng
    const q = `SELECT data FROM (SELECT data, at, row_number() OVER (PARTITION BY owner ORDER BY at DESC) rn FROM alert_events) t
               WHERE rn <= 200 ORDER BY at DESC`;
    return (await this.pool.query(q)).rows.map((r) => r.data);
  }
  async upsertAlert(a) {
    await this.pool.query(
      `INSERT INTO alerts(id, owner, data) VALUES ($1,$2,$3)
       ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`, [a.id, a.owner, a]);
  }
  async deleteAlert(id) { await this.pool.query('DELETE FROM alerts WHERE id = $1', [id]); }
  async insertEvent(ev) {
    await this.pool.query('INSERT INTO alert_events(id, owner, at, data) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [ev.id, ev.owner, ev.at, ev]);
  }
  async fpSave(sym, kind, day, data) {
    await this.pool.query(`INSERT INTO footprint(sym, kind, day, data) VALUES ($1,$2,$3,$4)
      ON CONFLICT (sym, kind, day) DO UPDATE SET data = EXCLUDED.data`, [sym, kind, day, JSON.stringify(data)]);
  }
  async fpGet(sym, kind, fromDay) {
    const r = await this.pool.query('SELECT day, data FROM footprint WHERE sym = $1 AND kind = $2 AND day >= $3 ORDER BY day', [sym, kind, fromDay]);
    return r.rows;
  }
  async fpHas(sym, kind, day) {
    return (await this.pool.query('SELECT 1 FROM footprint WHERE sym = $1 AND kind = $2 AND day = $3', [sym, kind, day])).rowCount > 0;
  }

  // ---- Tài khoản & phiên đăng nhập
  async usersLoad() { return (await this.pool.query('SELECT data FROM app_users')).rows.map((r) => r.data); }
  async userSave(u) { await this.pool.query('INSERT INTO app_users(username, data) VALUES ($1,$2) ON CONFLICT (username) DO UPDATE SET data = EXCLUDED.data', [u.username, u]); }
  async userDelete(username) { await this.pool.query('DELETE FROM app_users WHERE username = $1', [username]); }
  async sessionsLoad() {
    await this.pool.query('DELETE FROM app_sessions WHERE expires < $1', [Date.now()]);
    return (await this.pool.query('SELECT data FROM app_sessions')).rows.map((r) => r.data);
  }
  async sessionSave(sess) { await this.pool.query('INSERT INTO app_sessions(id, username, expires, data) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO UPDATE SET expires = EXCLUDED.expires, data = EXCLUDED.data', [sess.id, sess.username, sess.expires, sess]); }
  async sessionDelete(id) { await this.pool.query('DELETE FROM app_sessions WHERE id = $1', [id]); }
  async sessionsDeleteUser(username) { await this.pool.query('DELETE FROM app_sessions WHERE username = $1', [username]); }
  async paperLoadAll() { return (await this.pool.query('SELECT data FROM paper_accounts')).rows.map((r) => r.data); }
  async paperSave(acc) { await this.pool.query('INSERT INTO paper_accounts(username, data) VALUES ($1,$2) ON CONFLICT (username) DO UPDATE SET data = EXCLUDED.data, updated_at = now()', [acc.username, acc]); }
}
