import type { FeedStatus, Index, Stock } from './types';
import { authRequired, markKicked, type AlertEvent, type Signal } from './api';

type Listener = () => void;

/**
 * Kho dữ liệu phía client + kết nối WebSocket.
 * - Mỗi mã có danh sách listener riêng => chỉ dòng thay đổi mới render lại.
 * - Bỏ qua bản ghi có seq cũ hơn (chống đảo thứ tự).
 * - Tự kết nối lại (backoff) và đăng ký lại danh sách mã => nhận snapshot mới, không lệch dữ liệu.
 */
class Feed {
  stocks = new Map<string, Stock>();
  indices = new Map<string, Index>();
  groups: Record<string, string[]> = {};
  status: FeedStatus | null = null;
  conn: 'connecting' | 'open' | 'closed' = 'connecting';
  latency = 0;          // RTT trình duyệt <-> server (ms)
  lastUpdate = 0;       // thời điểm nhận batch gần nhất
  clockSkew = 0;

  private ws: WebSocket | null = null;
  private subs: string[] = [];
  private symListeners = new Map<string, Set<Listener>>();
  private globalListeners = new Set<Listener>();
  private retry = 0;
  private stopped = true;
  private sigListeners = new Set<(s: Signal) => void>();
  private alertListeners = new Set<(e: AlertEvent) => void>();
  private paperListeners = new Set<(e: any) => void>();
  private noticeListeners = new Set<() => void>();
  onNotice(l: () => void) { this.noticeListeners.add(l); return () => { this.noticeListeners.delete(l); }; }
  onPaper(l: (e: any) => void) { this.paperListeners.add(l); return () => { this.paperListeners.delete(l); }; }

  onSignal(l: (s: Signal) => void) { this.sigListeners.add(l); return () => { this.sigListeners.delete(l); }; }
  onAlert(l: (e: AlertEvent) => void) { this.alertListeners.add(l); return () => { this.alertListeners.delete(l); }; }

  connect() {
    if (this.ws && this.ws.readyState <= 1) return;
    this.stopped = false;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    this.ws = ws;
    this.conn = 'connecting'; this.emitGlobal();
    ws.onopen = () => {
      this.retry = 0; this.conn = 'open';
      if (this.subs.length && !this.paused) ws.send(JSON.stringify({ op: 'sub', syms: this.subs }));
      this.emitGlobal();
    };
    ws.onmessage = (ev) => this.onMessage(JSON.parse(ev.data));
    ws.onclose = (ev) => {
      this.conn = 'closed'; this.emitGlobal();
      if (ev.code === 4402) { markKicked(); this.stopped = true; authRequired(); return; } // đăng nhập ở trình duyệt khác
      if (ev.code === 4401) { this.stopped = true; authRequired(); return; } // chưa đăng nhập / bị đăng xuất
      if (this.stopped) return;
      const delay = Math.min(10_000, 500 * 2 ** this.retry++);
      setTimeout(() => this.connect(), delay);
    };
    ws.onerror = () => ws.close();
  }

  /** Đăng xuất: ngắt kết nối, không tự kết nối lại */
  disconnect() { this.stopped = true; this.ws?.close(); this.ws = null; }

  startPing() {
    setInterval(() => {
      if (this.ws?.readyState === 1) this.ws.send(JSON.stringify({ op: 'ping', t: performance.now() }));
    }, 5000);
  }

  subscribe(syms: string[]) {
    this.subs = [...new Set(syms)];
    if (this.ws?.readyState === 1 && !this.paused) this.ws.send(JSON.stringify({ op: 'sub', syms: this.subs }));
  }
  /** Tab bị ẩn quá 1 phút: tạm ngừng nhận bảng giá (tiết kiệm băng thông); mở lại tab => nhận lại ngay bản đầy đủ */
  private paused = false;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  watchVisibility() {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.hideTimer = setTimeout(() => { this.paused = true; if (this.ws?.readyState === 1) this.ws.send(JSON.stringify({ op: 'sub', syms: [] })); }, 60_000);
      } else {
        if (this.hideTimer) clearTimeout(this.hideTimer);
        if (this.paused) { this.paused = false; if (this.ws?.readyState === 1) this.ws.send(JSON.stringify({ op: 'sub', syms: this.subs })); }
      }
    });
  }

  private onMessage(m: any) {
    switch (m.type) {
      case 'hello':
        this.groups = m.groups || {};
        for (const ix of m.indices || []) this.indices.set(ix.code, ix);
        this.status = m; this.emitGlobal(); break;
      case 'snap':
      case 'q':
        for (const st of m.d as Stock[]) {
          const cur = this.stocks.get(st.s);
          if (m.type === 'q' && cur && cur.seq >= st.seq) continue;
          this.stocks.set(st.s, st);
          this.symListeners.get(st.s)?.forEach((l) => l());
        }
        this.lastUpdate = Date.now();
        if (m.type === 'snap') this.emitGlobal();
        break;
      case 'qd': // chỉ các trường thay đổi => gộp vào bản đang có
        for (const d of m.d as Partial<Stock>[]) {
          const cur = this.stocks.get(d.s!);
          if (!cur) continue;
          if (cur.seq >= (d.seq as number)) continue;
          this.stocks.set(d.s!, { ...cur, ...d } as Stock);
          this.symListeners.get(d.s!)?.forEach((l) => l());
        }
        this.lastUpdate = Date.now();
        break;
      case 'ix':
        for (const ix of m.d as Index[]) this.indices.set(ix.code, ix);
        this.emitGlobal(); break;
      case 'status':
        this.status = m; this.clockSkew = Date.now() - m.now; this.emitGlobal(); break;
      case 'sig':
        this.sigListeners.forEach((l) => l(m.d)); break;
      case 'alert':
        this.alertListeners.forEach((l) => l(m.d)); break;
      case 'notice':
        this.noticeListeners.forEach((l) => l()); break;
      case 'paper': { // lệnh vừa khớp
        this.paperListeners.forEach((l) => l(m.d));
        if (m.d?.type === 'reset') this.noticeListeners.forEach((l) => l());
        const t = m.d?.trade;
        if (t) this.alertListeners.forEach((l) => l({ id: t.id, msg: `✅ Khớp lệnh ${t.side === 'B' ? 'MUA' : 'BÁN'} ${t.qty.toLocaleString('vi-VN')} ${t.sym} giá ${t.price}` } as any));
        break;
      }
      case 'pong':
        this.latency = Math.round(performance.now() - m.t); this.emitGlobal(); break;
    }
  }

  onSymbol(sym: string, l: Listener) {
    let set = this.symListeners.get(sym);
    if (!set) { set = new Set(); this.symListeners.set(sym, set); }
    set.add(l);
    return () => { set!.delete(l); };
  }
  onGlobal(l: Listener) { this.globalListeners.add(l); return () => { this.globalListeners.delete(l); }; }
  private emitGlobal() { this.globalListeners.forEach((l) => l()); }
}

export const feed = new Feed();
