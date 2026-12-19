// Chép toàn bộ dữ liệu từ một Postgres cũ (VD Neon) sang Postgres mới (VD cài trên máy chủ).
// Không phụ thuộc phiên bản Postgres (không dùng pg_dump), an toàn chạy lại nhiều lần.
//
//   SRC_URL='postgresql://...neon.tech/neondb?sslmode=require' \
//   DATABASE_URL='postgresql://ssi:...@127.0.0.1:5432/ssi_hoankiem' \
//   node scripts/migrate-db.js [--replace]
//
// Mặc định: dòng đã có ở đích (trùng khóa) được GIỮ NGUYÊN.
// --replace : xóa sạch dữ liệu ở đích trước khi chép (dùng khi chuyển hẳn sang máy chủ mới).
import pg from 'pg';
import { createStorage, cleanDbUrl } from '../src/storage.js';

const TABLES = ['app_users', 'app_sessions', 'paper_accounts', 'alerts', 'alert_events', 'footprint'];
const JSON_TYPES = new Set([114, 3802]); // json, jsonb
const replace = process.argv.includes('--replace');
const quiet = { info() {}, warn: console.warn, error: console.error };

const src = process.env.SRC_URL && cleanDbUrl(process.env.SRC_URL);
const dst = process.env.DATABASE_URL && cleanDbUrl(process.env.DATABASE_URL);
if (!src || !dst) { console.error('Thiếu SRC_URL (DB cũ) hoặc DATABASE_URL (DB mới).'); process.exit(1); }
if (src === dst) { console.error('SRC_URL và DATABASE_URL trùng nhau.'); process.exit(1); }

const isLocal = (u) => /localhost|127\.0\.0\.1|\/tmp|host=\//.test(u);
const pool = (u) => new pg.Pool({ connectionString: u, max: 2, ssl: isLocal(u) ? false : { rejectUnauthorized: false } });

// Tạo bảng ở DB mới bằng chính code của web (giống hệt khi server khởi động)
const st = await createStorage(quiet);
if (st.kind !== 'PostgreSQL') { console.error('DATABASE_URL không kết nối được Postgres.'); process.exit(1); }
await st.pool?.end();

const a = pool(src), b = pool(dst);
const exists = async (p, t) => (await p.query('SELECT to_regclass($1) r', [`public.${t}`])).rows[0].r !== null;
const c = await b.connect();
try {
  await c.query('BEGIN');
  for (const t of TABLES) {
    if (!(await exists(a, t))) { console.log(`- ${t}: DB cũ không có bảng này, bỏ qua`); continue; }
    const r = await a.query(`SELECT * FROM ${t}`);
    if (replace) await c.query(`DELETE FROM ${t}`);
    const cols = r.fields.map((f) => f.name);
    const sql = `INSERT INTO ${t}(${cols.join(',')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(',')}) ON CONFLICT DO NOTHING`;
    let n = 0;
    for (const row of r.rows) {
      const vals = r.fields.map((f) => (JSON_TYPES.has(f.dataTypeID) && row[f.name] !== null ? JSON.stringify(row[f.name]) : row[f.name]));
      n += (await c.query(sql, vals)).rowCount;
    }
    console.log(`- ${t}: ${r.rowCount} dòng ở DB cũ, chép mới ${n}`);
  }
  await c.query('COMMIT');
  console.log('XONG. Khởi động lại web để nạp dữ liệu mới.');
} catch (e) {
  await c.query('ROLLBACK');
  console.error('LỖI, đã hoàn tác, DB mới không bị thay đổi:', e.message);
  process.exitCode = 1;
} finally {
  c.release(); await a.end(); await b.end();
}
