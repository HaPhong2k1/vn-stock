import { WebSocketServer } from 'ws';
import { config } from './config.js';
import { sessionOf } from './market-hours.js';

/**
 * Phân phối realtime xuống trình duyệt.
 * - Client gửi {op:'sub', syms:[...]} -> nhận ngay snapshot các mã đó, sau đó chỉ nhận thay đổi.
 * - Thay đổi được gom theo chu kỳ flushMs (chỉ giữ trạng thái mới nhất => không sai lệch, giảm băng thông).
 * - Mỗi bản ghi có seq tăng dần để client loại bản cũ.
 */
export function createHub(server, store, provider, log = console, { authenticate, recheck } = {}) {
  const wss = new WebSocketServer({ server, path: '/ws', perMessageDeflate: { threshold: 1024 } });
  const dirty = new Set();
  const dirtyIx = new Set();
  store.on('stock', (st) => dirty.add(st.s));
  store.on('index', (ix) => dirtyIx.add(ix.code));

  const send = (ws, msg) => { if (ws.readyState === 1 && ws.bufferedAmount < 4e6) ws.send(JSON.stringify(msg)); };
  const statusMsg = () => ({
    type: 'status', session: sessionOf(), provider: config.provider,
    feed: { connected: provider.status.connected, lastMsgAt: provider.status.lastMsgAt, lastResyncAt: provider.status.lastResyncAt, reconnects: provider.status.reconnects },
    clients: wss.clients.size, now: Date.now(),
  });

  wss.on('connection', (ws, req) => {
    // Bắt buộc đăng nhập: cookie phiên hợp lệ, nếu không đóng với mã 4401 (trình duyệt sẽ hiện màn đăng nhập)
    const who = authenticate ? authenticate(req) : null;
    if (authenticate && !who) { ws.close(4401, 'auth'); return; }
    if (who) { ws.user = who.user.username; ws.owner = 'u:' + who.user.username; ws.sid = who.session.id; }
    ws.since = Date.now(); ws.ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    ws.ua = String(req.headers['user-agent'] || '').slice(0, 160);
    ws.subs = new Set();
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    send(ws, { ...statusMsg(), type: 'hello', groups: store.groups, indices: [...store.indices.values()] });
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw); } catch { return; }
      if (m.op === 'sub' && Array.isArray(m.syms)) {
        const syms = m.syms.slice(0, 2000).map((s) => String(s).toUpperCase());
        ws.subs = new Set(syms);
        send(ws, { type: 'snap', d: syms.map((s) => store.stocks.get(s)).filter(Boolean), ts: Date.now() });
      } else if (m.op === 'ping') {
        send(ws, { type: 'pong', t: m.t, now: Date.now() });
      }
    });
  });

  setInterval(() => {
    if (!dirty.size && !dirtyIx.size) return;
    const rows = [...dirty].map((s) => store.stocks.get(s));
    const ix = [...dirtyIx].map((c) => store.indices.get(c));
    dirty.clear(); dirtyIx.clear();
    const ts = Date.now();
    for (const ws of wss.clients) {
      const d = rows.filter((r) => ws.subs.has(r.s));
      if (d.length) send(ws, { type: 'q', d, ts });
      if (ix.length) send(ws, { type: 'ix', d: ix, ts });
    }
  }, config.flushMs);

  setInterval(() => { const m = statusMsg(); for (const ws of wss.clients) send(ws, m); }, 2000);
  // Heartbeat: dọn kết nối chết
  setInterval(() => {
    for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; ws.ping(); }
  }, 15_000);
  // 1 tài khoản = 1 phiên: định kỳ đóng kết nối có phiên đã bị thu hồi (đăng nhập nơi khác, bị khoá, đổi mật khẩu)
  if (recheck) setInterval(() => {
    for (const ws of wss.clients) if (ws.sid) { const code = recheck(ws); if (code) ws.close(code, code === 4402 ? 'elsewhere' : 'auth'); }
  }, 3000);
  log.info('[hub] websocket tại /ws');
  return {
    wss,
    broadcast: (msg) => { for (const ws of wss.clients) send(ws, msg); },
    sendTo: (owner, msg) => { for (const ws of wss.clients) if (ws.owner === owner) send(ws, msg); },
    /** Danh sách kết nối đang mở (mỗi tab trình duyệt = 1 kết nối) */
    online: () => [...wss.clients].filter((ws) => ws.readyState === 1).map((ws) => ({ user: ws.user || '', since: ws.since, ip: ws.ip, ua: ws.ua, subs: ws.subs.size })),
    /** Ngắt kết nối của 1 người (bị khoá / đăng xuất từ xa) hoặc 1 phiên */
    kick: (pred, code = 4401, why = 'auth') => { for (const ws of wss.clients) if (pred(ws)) ws.close(code, why); },
  };
}
