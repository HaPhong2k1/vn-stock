// Bộ nhớ đệm nến phía trình duyệt + tải trước khi rê chuột vào mã => mở biểu đồ gần như tức thì.
// Dữ liệu đệm tối đa 60 giây; biểu đồ vẫn tự đồng bộ phần nến mới nhất với server mỗi 2,5 giây.
export type CBar = { time: number; open: number; high: number; low: number; close: number; volume: number };
export const SPAN: Record<string, number> = { '1': 5, '5': 15, '15': 40, '1H': 120, '4H': 240, '1D': 730, '1W': 2500, '1M': 9200 };
const TTL = 60_000, MAX = 60;
const cache = new Map<string, { t: number; p: Promise<CBar[]> }>();

export function getCandles(sym: string, res: string): Promise<CBar[]> {
  const key = `${sym}|${res}`, hit = cache.get(key);
  if (hit && Date.now() - hit.t < TTL) return hit.p.then((a) => a.slice());
  const to = Math.floor(Date.now() / 1000);
  const p = fetch(`/api/candles?symbol=${encodeURIComponent(sym)}&resolution=${res}&from=${to - (SPAN[res] || 730) * 86400}&to=${to}`)
    .then((r) => r.json())
    .then((rows) => { if (!Array.isArray(rows)) throw new Error(rows?.error || 'lỗi tải nến'); return rows as CBar[]; });
  cache.set(key, { t: Date.now(), p });
  p.catch(() => cache.delete(key));
  if (cache.size > MAX) cache.delete(cache.keys().next().value!);
  return p.then((a) => a.slice());
}

/** Tải trước (khi rê chuột ~120ms vào một mã) — khung mặc định của biểu đồ là Ngày */
let timer: ReturnType<typeof setTimeout> | undefined;
export function prefetchCandles(sym: string, res = lastRes()) {
  clearTimeout(timer);
  timer = setTimeout(() => { getCandles(sym, res).catch(() => {}); }, 120);
}
export const cancelPrefetch = () => clearTimeout(timer);
export function lastRes() { try { return localStorage.getItem('chartRes') || '1D'; } catch { return '1D'; } }
