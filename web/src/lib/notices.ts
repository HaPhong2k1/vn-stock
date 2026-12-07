import { useSyncExternalStore } from 'react';
import { api } from './api';
import { feed } from './feed';

/**
 * Thông báo của tài khoản (badge số trên chuông ở menu):
 *  - từ server: kết quả yêu cầu cấp lại vốn; quản trị viên: yêu cầu chờ duyệt, đăng ký mới
 *  - realtime trên trình duyệt: cảnh báo giá kích hoạt, lệnh giả lập khớp
 * Trạng thái "đã đọc" lưu theo tài khoản trên trình duyệt này.
 */
export interface Notice { id: string; at: number; kind: 'ok' | 'bad' | 'info' | 'alert'; title: string; body?: string; view?: string }

let user = '';
let server: Notice[] = [];
let local: Notice[] = [];
let read = new Set<string>();
let snap: { list: Notice[]; unread: number } = { list: [], unread: 0 };
const subs = new Set<() => void>();
const ls = {
  get: <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(`${k}:${user}`); return v ? JSON.parse(v) : d; } catch { return d; } },
  set: (k: string, v: unknown) => { try { localStorage.setItem(`${k}:${user}`, JSON.stringify(v)); } catch { /* */ } },
};
function emit() {
  const list = [...server, ...local].sort((a, b) => b.at - a.at).slice(0, 60);
  snap = { list, unread: list.filter((n) => !read.has(n.id)).length };
  subs.forEach((f) => f());
}
async function refresh() {
  if (!user) return;
  try { server = await api<Notice[]>('/me/notices'); emit(); } catch { /* */ }
}

let stop: (() => void) | null = null;
/** Gọi khi đăng nhập (một lần) */
export function startNotices(username: string) {
  stop?.();
  user = username; server = []; local = ls.get<Notice[]>('notLocal', []); read = new Set(ls.get<string[]>('notRead', []));
  emit(); refresh();
  const t = setInterval(refresh, 60_000);
  const off1 = feed.onNotice(refresh);
  const off2 = feed.onAlert((ev: any) => {
    local = [{ id: 'a:' + ev.id, at: ev.at || Date.now(), kind: 'alert' as const, title: ev.msg, view: ev.msg?.includes('giả lập') ? 'trade' : 'alerts' }, ...local.filter((n) => n.id !== 'a:' + ev.id)].slice(0, 40);
    ls.set('notLocal', local); emit();
  });
  stop = () => { clearInterval(t); off1(); off2(); };
}
export function markRead(ids?: string[]) {
  for (const id of ids || snap.list.map((n) => n.id)) read.add(id);
  ls.set('notRead', [...read].slice(-300)); emit();
}
export function clearLocal() { local = []; ls.set('notLocal', local); emit(); }
export const isRead = (id: string) => read.has(id);
export function useNotices() {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => snap);
}
