import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import express from 'express';
import compression from 'compression';
import { config } from './config.js';
import { MarketStore } from './market-store.js';
import { VpsProvider } from './providers/vps.js';
import { SimProvider } from './providers/sim.js';
import { createHub } from './ws-hub.js';
import { getHistory } from './history.js';
import { sessionOf } from './market-hours.js';
import { DailyStore } from './daily.js';
import { Analytics } from './analytics.js';
import { AlertEngine, ALERT_TYPES } from './alerts.js';
import { createStorage } from './storage.js';
import { startKeepAlive } from './keepalive.js';
import { TickCollector } from './ticks.js';
import { Candles } from './candles.js';
import { Auth, COOKIE, readCookie } from './auth.js';
import { PaperTrading } from './paper.js';
import { TrendMa, TM_KEYS } from './trendma.js';
import { SECTORS } from '../../shared/sectors.js';
import { MarketInfo } from './market-info.js';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import zlib from 'node:zlib';

const store = new MarketStore();
const provider = config.provider === 'sim' ? new SimProvider(store) : new VpsProvider(store);
const daily = new DailyStore();
daily.loadCache();
const analytics = new Analytics(store, daily);
const storage = await createStorage();
const alerts = new AlertEngine(store, analytics, storage);
const ticks = new TickCollector(store, storage, console, { persist: config.features.footprint });
provider.ticks = ticks;
const candles = new Candles(store, ticks, daily);
const trendMa = new TrendMa(store, candles);
await alerts.init();
const auth = new Auth(storage);
await auth.init();
// PAPER_ALWAYS_OPEN=1: chỉ để thử nghiệm ngoài giờ (khớp lệnh giả lập cả khi thị trường đóng cửa)
const paper = new PaperTrading(store, storage, console, process.env.PAPER_ALWAYS_OPEN === '1' ? { exSess: () => 'CONT' } : {});
await paper.init();
const app = express();
app.set('trust proxy', 1); // Render đứng sau proxy HTTPS
app.use(compression());
app.use(express.json({ limit: '64kb' }));

// ---- Theo dõi tải server (hiển thị ở trang Quản trị)
const loop = monitorEventLoopDelay({ resolution: 20 }); loop.enable();
const perf = { cpu: 0, loopP99: 0, loopMax: 0, reqs: 0, reqPerMin: 0 };
{ let c0 = process.cpuUsage(), t0 = Date.now();
  setInterval(() => {
    const c = process.cpuUsage(c0), dt = Date.now() - t0;
    perf.cpu = Math.round(((c.user + c.system) / 1000 / dt) * 100); perf.loopP99 = Math.round(loop.percentile(99) / 1e6); perf.loopMax = Math.round(loop.max / 1e6);
    perf.reqPerMin = Math.round((perf.reqs * 60_000) / dt); perf.reqs = 0;
    loop.reset(); c0 = process.cpuUsage(); t0 = Date.now();
  }, 15_000).unref(); }

// ---- Đăng nhập
// Sau Cloudflare: IP thật của người dùng nằm ở header CF-Connecting-IP (chỉ tin khi bật BEHIND_CLOUDFLARE=1)
const ipOf = (req) => (process.env.BEHIND_CLOUDFLARE === '1' && req.get('cf-connecting-ip')) || req.ip || '';
const setCookie = (req, res, token, maxAgeSec) => res.setHeader('Set-Cookie',
  `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${req.secure ? '; Secure' : ''}`);
const who = (req) => auth.resolve(readCookie(req.headers.cookie, COOKIE));
const asyncH = (fn) => async (req, res) => { try { res.json(await fn(req, res)); } catch (e) { res.status(e.status || 500).json({ error: e.message }); } };

app.get('/api/auth/me', (req, res) => {
  const w = who(req);
  if (!w) return res.status(401).json({ error: 'Chưa đăng nhập', auth: true, setup: auth.needsSetup, elsewhere: auth.kickedElsewhere(readCookie(req.headers.cookie, COOKIE)) });
  res.json({ user: auth.publicUser(w.user), features: config.features });
});
app.post('/api/auth/login', asyncH(async (req, res) => {
  const { token, user } = await auth.login(req.body?.username, req.body?.password, { ip: ipOf(req), ua: req.get('user-agent') });
  hub.kick((ws) => ws.user === user.username, 4402, 'elsewhere'); // đẩy phiên ở trình duyệt khác ra
  setCookie(req, res, token, 30 * 86400);
  return { user: auth.publicUser(user), features: config.features };
}));
app.post('/api/auth/logout', asyncH(async (req, res) => {
  await auth.logout(readCookie(req.headers.cookie, COOKIE)); setCookie(req, res, '', 0); return { ok: true };
}));
// Lần đầu (chưa có tài khoản nào): người tạo đầu tiên là quản trị viên
app.post('/api/auth/setup', asyncH(async (req, res) => {
  if (!auth.needsSetup) throw Object.assign(new Error('Đã có tài khoản quản trị'), { status: 403 });
  auth.checkRate(ipOf(req));
  await auth.createUser({ ...req.body, role: 'admin', active: true });
  const { token, user } = await auth.login(req.body?.username, req.body?.password, { ip: ipOf(req), ua: req.get('user-agent') });
  setCookie(req, res, token, 30 * 86400);
  return { user: auth.publicUser(user) };
}));
// Tự đăng ký: tài khoản chờ quản trị viên duyệt
app.post('/api/auth/register', asyncH(async (req) => {
  if (auth.needsSetup) throw Object.assign(new Error('Hệ thống chưa có quản trị viên'), { status: 400 });
  auth.checkRate(ipOf(req)); auth.fail(ipOf(req)); // tính vào giới hạn để chống tạo hàng loạt
  const name = String(req.body?.name || '').trim();
  if (name.length < 2) throw Object.assign(new Error('Vui lòng nhập Họ tên'), { status: 400 });
  if (req.body?.password2 !== undefined && req.body.password2 !== req.body.password) throw Object.assign(new Error('Mật khẩu nhập lại không khớp'), { status: 400 });
  const u = await auth.createUser({ username: req.body?.username, password: req.body?.password, name, note: req.body?.note, phone: req.body?.phone, requirePhone: true, active: auth.autoApprove });
  if (!u.active) noticeAdmins();
  return { ok: true, pending: !u.active };
}));

app.get('/api/health', (req, res) => {
  const w = who(req);
  if (!w) return res.json({ ok: true }); // công khai (keepalive), không lộ chi tiết
  res.json({
    ok: true, provider: config.provider, session: sessionOf(), symbols: store.stocks.size,
    feed: provider.status, lastFeedAt: store.lastFeedAt,
    storage: storage.kind, storageError: storage.error || undefined, alerts: alerts.alerts.length,
    history: { asOf: daily.asOf, loading: daily.loading, progress: daily.progress, symbols: daily.bars.size },
  });
});

// Mọi API còn lại: bắt buộc đăng nhập
app.use('/api', (req, res, next) => {
  const w = who(req);
  if (!w) return res.status(401).json({ error: 'Phiên đăng nhập đã hết hạn — vui lòng đăng nhập lại', auth: true, elsewhere: auth.kickedElsewhere(readCookie(req.headers.cookie, COOKIE)) });
  req.user = w.user; req.sess = w.session; perf.reqs++;
  next();
});
app.post('/api/auth/password', asyncH(async (req) => {
  const ok = await auth.login(req.user.username, req.body?.old, { ip: ipOf(req) }).catch(() => null);
  if (!ok) throw Object.assign(new Error('Mật khẩu hiện tại không đúng'), { status: 400 });
  await auth.logout(ok.token);
  await auth.setPassword(req.user.username, req.body?.password);
  return { ok: true };
}));

// Sửa thông tin tài khoản của chính mình
app.patch('/api/auth/me', asyncH(async (req) => auth.publicUser(await auth.updateUser(req.user.username, { name: req.body?.name, ...(req.body?.phone !== undefined ? { phone: req.body.phone } : {}) }))));
// Watchlist (danh mục theo dõi) — lưu theo tài khoản
// Thông báo của tài khoản (chuông ở menu): kết quả yêu cầu cấp lại vốn; quản trị viên: yêu cầu chờ duyệt, đăng ký mới
app.get('/api/me/notices', asyncH(async (req) => {
  const me = req.user, out = [];
  const rr = paper.accounts.get(me.username)?.resetReq;
  if (rr && rr.status !== 'PENDING' && rr.doneAt && Date.now() - rr.doneAt < 7 * 86400e3) {
    const ok = rr.status === 'APPROVED';
    out.push({ id: `reset:${rr.doneAt}`, at: rr.doneAt, kind: ok ? 'ok' : 'bad', view: 'trade',
      title: ok ? 'Yêu cầu cấp lại vốn đã được duyệt' : 'Yêu cầu cấp lại vốn bị từ chối',
      body: ok ? `Tài khoản giao dịch đã được làm lại với vốn ${Math.round(rr.capital).toLocaleString('vi-VN')}đ` : 'Quản trị viên đã từ chối yêu cầu. Bạn có thể gửi lại yêu cầu khác.' });
  }
  if (me.role === 'admin') {
    for (const r of paper.resetRequests().filter((x) => x.status === 'PENDING'))
      out.push({ id: `rreq:${r.user}:${r.at}`, at: r.at, kind: 'info', view: 'admin', title: `${r.user} xin cấp lại vốn ${Math.round(r.capital).toLocaleString('vi-VN')}đ`, body: r.note || 'Chờ bạn duyệt ở màn Quản trị' });
    for (const u of auth.users.values()) if (!u.active && !u.lastLogin)
      out.push({ id: `reg:${u.username}:${u.createdAt}`, at: u.createdAt, kind: 'info', view: 'admin', title: `Đăng ký mới: ${u.username}${u.name ? ` (${u.name})` : ''}`, body: 'Chờ bạn duyệt ở màn Quản trị' });
  }
  return out.sort((a, b) => b.at - a.at);
}));
const noticeAdmins = () => { for (const u of auth.users.values()) if (u.role === 'admin') hub.sendTo('u:' + u.username, { type: 'notice' }); };
app.get('/api/me/watchlists', asyncH(async (req) => auth.getWatchlists(req.user.username)));
app.put('/api/me/watchlists', asyncH(async (req) => auth.setWatchlists(req.user.username, req.body?.lists)));
app.get('/api/sectors', asyncH(async () => SECTORS.map((g) => ({ ...g, syms: g.syms.filter((x) => store.stocks.has(x)) }))));

// ---- Chỉ báo phái sinh "Theo xu hướng MA" (khung 5 phút lọc theo xu hướng 4 giờ / ngày) & kiểm định
app.get('/api/vn30f/trendma', asyncH(async (req) => {
  if (!config.features.trendma) throw Object.assign(new Error('Chỉ báo đã tắt'), { status: 404 });
  let raw = {}; try { raw = JSON.parse(String(req.query.opts || '{}')); } catch { /* bỏ qua */ }
  const opts = Object.fromEntries(Object.entries(raw).filter(([k]) => TM_KEYS.includes(k)));
  return trendMa.compute(String(req.query.symbol || 'VN30F1M'), { days: Number(req.query.days) || 120, opts });
}));

// ---- Giao dịch giả lập
app.get('/api/paper', asyncH(async (req) => paper.view(req.user.username, req.query.rev)));
app.post('/api/paper/orders', asyncH(async (req) => { const o = paper.place(req.user.username, req.body || {}); return { order: o, account: paper.view(req.user.username) }; }));
app.delete('/api/paper/orders/:id', asyncH(async (req) => { paper.cancel(req.user.username, req.params.id); return paper.view(req.user.username); }));
// Làm lại tài khoản: quản trị viên làm ngay; người dùng gửi yêu cầu chờ quản trị viên duyệt
app.post('/api/paper/reset', asyncH(async (req) => {
  if (req.user.role === 'admin') return paper.reset(req.user.username, req.body?.capital);
  const r = paper.requestReset(req.user.username, req.body?.capital, req.body?.note); noticeAdmins(); return r;
}));
app.delete('/api/paper/reset', asyncH(async (req) => { const r = paper.cancelResetRequest(req.user.username); noticeAdmins(); return r; }));
app.get('/api/paper/leaderboard', asyncH(async () => paper.leaderboard()));

// ---- Quản trị
const adminOnly = (req) => { if (req.user.role !== 'admin') throw Object.assign(new Error('Chỉ dành cho quản trị viên'), { status: 403 }); };
// Chỉ báo nâng cao (SMC, Sóng thần, Footprint): quản trị viên + thành viên
const proOnly = (req) => { if (!['admin', 'member'].includes(req.user.role)) throw Object.assign(new Error('Chức năng dành cho Thành viên'), { status: 403 }); };
app.get('/api/admin/users', asyncH(async (req) => {
  adminOnly(req);
  const conns = hub.online();
  const sess = [...auth.sessions.values()];
  return [...auth.users.values()].map((u) => {
    const c = conns.filter((x) => x.user === u.username);
    return { ...auth.publicUser(u), online: c.length > 0, tabs: c.length, onlineSince: c.length ? Math.min(...c.map((x) => x.since)) : 0,
      ips: [...new Set(c.map((x) => x.ip))], sessions: sess.filter((x) => x.username === u.username).length };
  }).sort((a, b) => Number(b.online) - Number(a.online) || Number(a.active) - Number(b.active) || b.lastSeen - a.lastSeen);
}));
app.post('/api/admin/users', asyncH(async (req) => { adminOnly(req); return auth.publicUser(await auth.createUser({ ...req.body, active: req.body?.active ?? true })); }));
app.patch('/api/admin/users/:u', asyncH(async (req) => {
  adminOnly(req);
  const u = await auth.updateUser(req.params.u, req.body || {});
  // khoá tài khoản hoặc quản trị viên cấp lại mật khẩu => huỷ mọi phiên, trình duyệt của người đó quay về màn đăng nhập
  if (!u.active || (req.body?.password && u.username !== req.user.username)) { await auth.logoutUser(u.username); hub.kick((ws) => ws.user === u.username); }
  return auth.publicUser(u);
}));
app.delete('/api/admin/users/:u', asyncH(async (req) => {
  adminOnly(req);
  if (req.params.u === req.user.username) throw Object.assign(new Error('Không thể tự xoá tài khoản đang dùng'), { status: 400 });
  await auth.deleteUser(req.params.u); hub.kick((ws) => ws.user === req.params.u); return { ok: true };
}));
app.post('/api/admin/users/:u/logout', asyncH(async (req) => {
  adminOnly(req); await auth.logoutUser(req.params.u); hub.kick((ws) => ws.user === req.params.u); return { ok: true };
}));
app.get('/api/admin/paper-resets', asyncH(async (req) => { adminOnly(req); return paper.resetRequests().map((r) => ({ ...r, name: auth.users.get(r.user)?.name || '' })); }));
app.post('/api/admin/paper-resets/:u', asyncH(async (req) => { adminOnly(req); const r = await paper.resolveReset(req.params.u, !!req.body?.approve, req.user.username); noticeAdmins(); return r; }));
app.get('/api/admin/stats', asyncH(async (req) => {
  adminOnly(req);
  const conns = hub.online(), m = process.memoryUsage();
  return {
    onlineUsers: new Set(conns.map((c) => c.user)).size, connections: conns.length, users: auth.users.size,
    pending: [...auth.users.values()].filter((u) => !u.active).length, resetPending: paper.resetRequests().filter((r) => r.status === 'PENDING').length,
    activeToday: [...auth.users.values()].filter((u) => u.lastSeen > Date.now() - 86400_000).length,
    server: { cpu: perf.cpu, loopP99: perf.loopP99, loopMax: perf.loopMax, rssMB: Math.round(m.rss / 1e6), heapMB: Math.round(m.heapUsed / 1e6),
      uptimeMin: Math.round(process.uptime() / 60), reqPerMin: perf.reqPerMin, analytics: analytics.stats,
      // băng thông: tổng từ lúc khởi động và tốc độ 60 phút gần nhất
      bwMB: Math.round(bwTotal() / 1e5) / 10, bwHourMB: bw.hist.length ? Math.round((bwTotal() - bw.hist[0].b) / 1e5 * 60 / Math.max(1, (Date.now() - bw.hist[0].at) / 60_000)) / 10 : null },
    storage: storage.kind, feed: provider.status.connected, session: sessionOf(),
  };
}));

const owner = (req) => 'u:' + req.user.username; // cảnh báo gắn với tài khoản (dùng được trên mọi thiết bị)
const wrap = (fn) => (req, res) => { try { res.json(fn(req)); } catch (e) { res.status(e.status || 500).json({ error: e.message }); } };

// Bộ lọc: ~1,8 MB JSON (~210 KB nén). Để tiết kiệm băng thông: dựng lại tối đa 2 giây/lần, đánh số phiên bản từng dòng;
// trình duyệt gửi ?v=<phiên bản đã có> và chỉ nhận các dòng thay đổi (đầu tiên / quá cũ => nhận đủ).
const scr = { at: 0, ver: 0, rows: new Map(), meta: {} }; // sym -> { json, ver }
const scrBuild = () => {
  if (Date.now() - scr.at < 2000) return;
  scr.at = Date.now();
  const ver = scr.ver + 1; let changed = false;
  for (const r of analytics.rows()) {
    const json = JSON.stringify(r), cur = scr.rows.get(r.s);
    if (!cur || cur.json !== json) { scr.rows.set(r.s, { json, ver }); changed = true; }
  }
  if (changed) scr.ver = ver;
  scr.meta = { asOf: daily.asOf, loading: daily.loading, progress: daily.progress };
};
app.get('/api/screener', (req, res) => {
  try {
    proOnly(req); // Bộ lọc & Tín hiệu: quản trị viên + thành viên
    scrBuild();
    const since = Number(req.query.v) || 0;
    const full = !since || since > scr.ver;
    const rows = [];
    for (const x of scr.rows.values()) if (full || x.ver > since) rows.push(x.json);
    const json = `{"v":${scr.ver},"full":${full},"asOf":${JSON.stringify(scr.meta.asOf ?? null)},"loading":${!!scr.meta.loading},"progress":${JSON.stringify(scr.meta.progress ?? null)},"rows":[${rows.join(',')}]}`;
    res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store');
    res.end(json); // nén gzip bởi middleware compression
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
app.get('/api/signals', wrap(() => analytics.signals));
app.get('/api/alerts/types', wrap(() => Object.fromEntries(Object.entries(ALERT_TYPES).map(([k, v]) => [k, { label: v.label, kind: v.kind }]))));
app.get('/api/alerts', wrap((req) => alerts.list(owner(req))));
app.get('/api/alerts/history', wrap((req) => alerts.historyOf(owner(req))));
app.post('/api/alerts', wrap((req) => alerts.create(owner(req), req.body || {})));
app.patch('/api/alerts/:id', wrap((req) => alerts.update(owner(req), req.params.id, req.body || {})));
app.delete('/api/alerts/:id', wrap((req) => { alerts.remove(owner(req), req.params.id); return { ok: true }; }));

app.get('/api/groups', (_req, res) => res.json(store.groups));
app.get('/api/stock/:sym', (req, res) => {
  const st = store.stocks.get(req.params.sym.toUpperCase());
  st ? res.json(st) : res.status(404).json({ error: 'không tìm thấy mã' });
});
// Danh bạ mã cho hộp tìm kiếm: cổ phiếu, ETF, HĐ tương lai, chỉ số
const INDEX_DIR = [
  ['VNINDEX', 'Chỉ số VN-Index', 'HOSE'], ['VN30', 'Chỉ số VN30', 'HOSE'],
  ['HNX', 'Chỉ số HNX-Index', 'HNX'], ['HNX30', 'Chỉ số HNX30', 'HNX'], ['UPCOM', 'Chỉ số UPCoM-Index', 'UPCOM'],
];
const TYPE = { S: 'stock', E: 'etf', F: 'futures' };
app.get('/api/symbols', wrap(() => [
  ...[...store.stocks.values()].map((st) => {
    const m = store.meta?.get(st.s);
    return { s: st.s, name: m?.name || '', ex: st.ex, type: TYPE[m?.type] || (st.ex === 'PS' ? 'futures' : 'stock') };
  }),
  ...INDEX_DIR.map(([s, name, ex]) => ({ s, name, ex, type: 'index' })),
]));
// Footprint: KL mua/bán chủ động theo từng mức giá trong mỗi nến
const TF = new Set([60, 300, 900, 1800, 3600, 86400]);
app.get('/api/footprint', async (req, res) => {
  try {
    proOnly(req); // Footprint: quản trị viên + thành viên
    if (!config.features.footprint) throw Object.assign(new Error('Footprint đã tắt'), { status: 404 });
    const tf = Number(req.query.tf) || 60;
    if (!TF.has(tf)) throw Object.assign(new Error('tf không hợp lệ'), { status: 400 });
    // scope=hist&days=N: các phiên TRƯỚC (từ database, N phiên gần nhất); mặc định: phiên hôm nay
    const scope = req.query.scope === 'hist' ? 'hist' : 'today';
    const days = Math.min(20, Math.max(1, Number(req.query.days) || 5));
    res.json(await ticks.footprint(String(req.query.symbol || '').toUpperCase(), tf, { scope, days }));
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
// Nến cho biểu đồ (DNSE + dựng lại từ nến 1 phút / lệnh khớp cho phần gần đây). recent=1: chỉ phần mới để cập nhật liên tục
app.get('/api/candles', async (req, res) => {
  try { res.json(await candles.get(req.query.symbol, String(req.query.resolution || '1D'), { from: req.query.from, to: req.query.to, recent: req.query.recent === '1' })); }
  catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
app.get('/api/trades', async (req, res) => {
  try { res.json(await ticks.trades(String(req.query.symbol || '').toUpperCase(), Number(req.query.limit) || 100)); }
  catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
const marketInfo = new MarketInfo({ store, daily, getHistory, sectors: SECTORS });
app.get('/api/market', asyncH(async () => marketInfo.get()));
app.get('/api/indices', (_req, res) => res.json([...store.indices.values()]));
app.get('/api/history', async (req, res) => {
  try { res.json(await getHistory(req.query)); }
  catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});

// Phục vụ frontend đã build (web/dist)
const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');
if (fs.existsSync(dist)) {
  // file JS/CSS có mã băm trong tên => cho trình duyệt giữ 1 năm, không tải lại mỗi lần mở trang
  app.use('/assets', express.static(path.join(dist, 'assets'), { immutable: true, maxAge: '365d' }));
  app.use(express.static(dist, { maxAge: '1h' }));
  app.get(/^(?!\/api|\/ws).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

const server = http.createServer(app);
// Đếm băng thông gửi đi thật (byte qua socket, đã nén) — gói miễn phí của Render giới hạn 5 GB/tháng
const bw = { closed: 0, live: new Set(), start: Date.now(), hist: [] };
server.on('connection', (sock) => { bw.live.add(sock); sock.on('close', () => { bw.closed += sock.bytesWritten; bw.live.delete(sock); }); });
const bwTotal = () => { let t = bw.closed; for (const s of bw.live) t += s.bytesWritten; return t; };
setInterval(() => { bw.hist.push({ at: Date.now(), b: bwTotal() }); if (bw.hist.length > 61) bw.hist.shift(); }, 60_000).unref();
const hub = createHub(server, store, provider, console, {
  authenticate: (req) => auth.resolve(readCookie(req.headers.cookie, COOKIE)),
  // Kiểm tra lại phiên của kết nối đang mở (bị đăng xuất / đăng nhập nơi khác => đóng): null = còn hiệu lực
  recheck: (ws) => (auth.sessions.has(ws.sid) && auth.users.get(ws.user)?.active ? null : auth.hasSession(ws.user) ? 4402 : 4401),
});
if (config.features.signals) analytics.on('signal', (sig) => hub.broadcast({ type: 'sig', d: sig }));
alerts.onFire((ev, a) => hub.sendTo(ev.owner, { type: 'alert', d: ev, alert: a }));
paper.onEvent((username, ev) => hub.sendTo('u:' + username, { type: 'paper', d: ev }));
// HOST=127.0.0.1: chỉ nhận kết nối từ chính máy (qua Cloudflare Tunnel), máy khác trong mạng nội bộ không truy cập trực tiếp được
server.listen(config.port, process.env.HOST || undefined, () => console.log(`[server] http://${process.env.HOST || 'localhost'}:${config.port} (provider=${config.provider})`));
startKeepAlive();
provider.start()
  .then(async () => { daily.schedule(() => store.allSymbols()); await ticks.pin(store.groups.PS || []); if (config.features.footprint) ticks.maybeCollectDaily(); })
  .catch((e) => { console.error('[provider] khởi động lỗi', e); });
