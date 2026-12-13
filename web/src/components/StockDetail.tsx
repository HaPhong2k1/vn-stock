import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { isPro, feature } from '../lib/me';
import { createChart, type IChartApi, type ISeriesApi, type SeriesMarker, type UTCTimestamp, LineStyle, PriceScaleMode } from 'lightweight-charts';
import { sma, rsi, macd, bollinger, crossUp, crossDown } from '../../../shared/indicators.js';
import { useStock } from '../lib/hooks';
import { fmtPrice, fmtVol, priceClass } from '../lib/format';
import { api } from '../lib/api';
import { computeSMC } from '../../../shared/smc.js';
import { backtestEmaCross, BT_DEFAULTS, type BtOptions, type BtResult } from '../../../shared/strategy.js';
import { drawOverlay, drawFootprint, SMC_UI_DEFAULTS, FP_UI_DEFAULTS, type SmcSettings, type FpSettings, type FpDraw } from '../lib/smcDraw';
import { analyzeFootprint, autoRowSize, tickOf } from '../../../shared/footprint.js';
import { Backtest } from './Backtest';
import { SymbolSearch, loadSymbols } from './SymbolSearch';
import { useGlobal } from '../lib/hooks';
import { feed } from '../lib/feed';
import { INDICATORS, IND_BY_ID, type IndResult } from '../lib/indicatorDefs';
import { IndicatorDialog, type BuiltIn } from './IndicatorDialog';
import { DrawToolbar, DrawEditBar } from './DrawToolbar';
import { SidePanel } from './SidePanel';
import { EwPanel } from './EwPanel';
import { TrendPanel, TREND_LABEL, type TrendRes } from './TrendPanel';
import { TM_DEFAULTS } from '../../../shared/trendma.js';
import { computeEW, EW_DEFAULTS, type EwOptions, type EwResult } from '../../../shared/ewave.js';
import { drawEW } from '../lib/ewDraw';
import { getCandles, lastRes } from '../lib/candleCache';
import { TimeMap, renderDrawing, hitDrawing, dragHandle, moveDrawing, makeDrawing, toolName, toolPts, hasText, canFill, canExtend, loadDrawings, saveDrawings, type DCtx, type Drawing, type Pt, type Tool } from '../lib/drawings';

// Mặc định biểu đồ chỉ có nến (không chỉ báo) để mở nhanh, đỡ giật; người dùng tự bật khi cần.
// Chạy 1 lần cho người dùng cũ: tắt các chỉ báo đã lưu, Sóng thần về thuật toán gốc, thu gọn khung chỉ báo dưới.
const PLAIN_OV = { ma6: false, ma10: false, ma20: false, ma50: false, ma200: false, bb: false, signals: false };
try {
  if (localStorage.getItem('chartDefV') !== '2') {
    const off = (k: string, extra: object = {}) => { const v = JSON.parse(localStorage.getItem(k) || 'null'); if (v) localStorage.setItem(k, JSON.stringify({ ...v, enabled: false, ...extra })); };
    localStorage.setItem('chartOv', JSON.stringify(PLAIN_OV)); localStorage.setItem('inds', '[]'); localStorage.setItem('oscH', '0');
    off('smc'); off('fp'); off('emaCross'); off('ew', { mode: 'original' }); off('tm');
    localStorage.removeItem('vfc'); localStorage.removeItem('vfcMini');
    localStorage.setItem('chartDefV', '2');
  }
} catch { /* */ }
const load = <T,>(k: string, d: T): T => { try { return { ...d, ...JSON.parse(localStorage.getItem(k) || '{}') }; } catch { return d; } };
const saveLS = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* bỏ qua */ } };
const SMC_OPTS: [keyof SmcSettings, string][] = [
  ['internal', 'Cấu trúc nội bộ (internal)'], ['swing', 'Cấu trúc swing'], ['swingPoints', 'Điểm swing HH/HL/LH/LL'],
  ['strongWeak', 'Strong/Weak High/Low'], ['internalOB', 'Order block nội bộ'], ['swingOB', 'Order block swing'],
  ['eq', 'Đỉnh/đáy bằng (EQH/EQL)'], ['fvg', 'Fair Value Gap'], ['zones', 'Vùng Premium/Discount'], ['colorCandles', 'Tô màu nến theo xu hướng'],
  ['confluence', 'Lọc confluence (internal)'],
];

const VN = 7 * 3600; // hiển thị giờ VN trên trục thời gian (thư viện dùng UTC)
const RES = [['1', '1 phút'], ['5', '5 phút'], ['15', '15 phút'], ['1H', '1 giờ'], ['4H', '4 giờ'], ['1D', 'Ngày'], ['1W', 'Tuần'], ['1M', 'Tháng']] as const;
const SPAN: Record<string, number> = { '1': 5, '5': 15, '15': 40, '1H': 120, '4H': 240, '1D': 730, '1W': 2500, '1M': 9200 };
/** Khung >= ngày */
const isDW = (r: string) => r === '1D' || r === '1W' || r === '1M';
const STEP: Record<string, number> = { '1': 60, '5': 300, '15': 900, '1H': 3600 };
// Khung có footprint (giây); khung Tuần không hỗ trợ
const FP_TF: Record<string, number> = { '1': 60, '5': 300, '15': 900, '1H': 3600, '1D': 86400 };
/** Lệnh vẽ cho chỉ báo "Theo xu hướng MA": nhãn LONG/SHORT khi vào, kết quả khi thoát, dừng lỗ của lệnh đang mở */
function trendPrims(r: TrendRes, b: { time: number; high: number; low: number }[]) {
  const idx = (t: number) => { let lo = 0, hi = b.length - 1; while (lo <= hi) { const m = (lo + hi) >> 1; if (b[m].time < t) lo = m + 1; else if (b[m].time > t) hi = m - 1; else return m; } return -1; };
  const labels: any[] = [], lines: any[] = [];
  const G = '#00E676', Rd = '#FF1744';
  for (const m of r.marks) {
    const i = idx(m.time); if (i < 0) continue;
    if (m.type === 'entry') labels.push({ x: i, y: m.side > 0 ? b[i].low : b[i].high, text: m.side > 0 ? 'LONG' : 'SHORT', color: '#FFFFFF', bg: m.side > 0 ? G : Rd, bgT: 10, style: m.side > 0 ? 'up' : 'down', size: 'small' });
    else if (m.type === 'exit') labels.push({ x: i, y: m.side > 0 ? b[i].high : b[i].low, text: `${(m.pts ?? 0) > 0 ? '+' : ''}${(m.pts ?? 0).toFixed(1)}`, color: (m.pts ?? 0) > 0 ? G : Rd, style: m.side > 0 ? 'down' : 'up', bg: '#000000', bgT: 60, size: 'tiny' });
    else labels.push({ x: i, y: m.side > 0 ? b[i].low : b[i].high, text: 'CHỜ', color: '#f0b90b', style: m.side > 0 ? 'up' : 'down', size: 'tiny' });
  }
  const st = r.state;
  if (st.pos && st.entryTime) {
    const i = idx(st.entryTime);
    if (i >= 0) {
      const x2 = b.length - 1 + 3;
      const ln = (y: number, c: string, txt: string, dash = 'dashed') => { lines.push({ x1: i, y1: y, x2, y2: y, color: c, width: 1.5, style: dash, t: 0 }); labels.push({ x: i + 1, y, text: `${txt} ${y.toFixed(1)}`, color: c, style: 'down', bg: '#000000', bgT: 35, size: 'tiny' }); };
      ln(st.entry!, '#FFFFFF', 'Vào', 'solid'); if (st.stop) ln(st.stop, Rd, 'Dừng lỗ');
    }
  }
  return { labels, lines, boxes: [] };
}
const RES_LABEL: Record<string, string> = { '1': '1 phút', '5': '5 phút', '15': '15 phút', '1H': '1 giờ', '4H': '4 giờ', '1D': 'Ngày', '1W': 'Tuần', '1M': 'Tháng' };
const RES_SHORT: Record<string, string> = { '1': '1m', '5': '5m', '15': '15m', '1H': '1H', '4H': '4H', '1D': '1D', '1W': '1W', '1M': '1M' };
const C = { up: '#0ecb81', down: '#f6465d', ma20: '#f0a020', ma50: '#3b82f6', bb: '#8b95a5', rsi: '#a855f7', macd: '#3b82f6', sig: '#f0a020' };

// Các đường MA (SMA giá đóng cửa) bật/tắt được
const MAS = [
  { k: 'ma6', n: 6, color: '#e91e63', w: 1 },
  { k: 'ma10', n: 10, color: '#00bcd4', w: 1 },
  { k: 'ma20', n: 20, color: '#f0a020', w: 2 },
  { k: 'ma50', n: 50, color: '#3b82f6', w: 1 },
  { k: 'ma200', n: 200, color: '#9c27b0', w: 2 },
] as const;
type MaKey = typeof MAS[number]['k'];

type Bar = { time: number; open: number; high: number; low: number; close: number; volume: number };
const T = (t: number) => (t + VN) as UTCTimestamp;
// Điểm chưa đủ dữ liệu => "whitespace" để 2 biểu đồ có cùng trục thời gian (đồng bộ cuộn/zoom)
const line = (bars: Bar[], vals: (number | null)[]) =>
  bars.map((b, i) => (vals[i] === null ? { time: T(b.time) } : { time: T(b.time), value: vals[i] as number }));

// Kiểu biểu đồ
const CHART_TYPES = [['candles', 'Nến'], ['ha', 'Heikin Ashi'], ['bars', 'Thanh OHLC'], ['line', 'Đường'], ['area', 'Vùng']] as const;
type ChartType = typeof CHART_TYPES[number][0];
/** Nến Heikin Ashi */
function heikinAshi(b: Bar[]): Bar[] {
  const out: Bar[] = [];
  for (let i = 0; i < b.length; i++) {
    const c = (b[i].open + b[i].high + b[i].low + b[i].close) / 4;
    const o = i === 0 ? (b[i].open + b[i].close) / 2 : (out[i - 1].open + out[i - 1].close) / 2;
    out.push({ ...b[i], open: o, close: c, high: Math.max(b[i].high, o, c), low: Math.min(b[i].low, o, c) });
  }
  return out;
}
// Chọn nhanh khoảng thời gian (như TradingView): khoảng -> khung thời gian phù hợp + số ngày lịch
const RANGES: { k: string; res: string; days: number | 'ytd' | 'all' }[] = [
  { k: '1N', res: '1', days: 1 }, { k: '5N', res: '5', days: 5 }, { k: '1T', res: '1H', days: 31 }, { k: '3T', res: '1D', days: 92 },
  { k: '6T', res: '1D', days: 183 }, { k: 'YTD', res: '1D', days: 'ytd' }, { k: '1 năm', res: '1D', days: 365 }, { k: 'Tất cả', res: '1W', days: 'all' },
];

/** Thứ Hai 00:00 UTC của tuần chứa t (mốc nến tuần) */
const monthStartOf = (t: number) => { const d = new Date((t + 7 * 3600) * 1000); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000; };
const weekStartOf = (t: number) => { const d = new Date((t + 7 * 3600) * 1000); const dow = (d.getUTCDay() + 6) % 7; return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - dow) / 1000; };

const INDEX_CODE: Record<string, string> = { VNINDEX: '10', VN30: '11', HNX: '02', HNX30: '12', UPCOM: '03' };

export function StockDetail({ sym, onClose, wide, onWide, full, onFull, onPick, watch = [], embed = false }: { sym: string; onClose: () => void; wide: boolean; onWide: () => void; full: boolean; onFull: () => void; onPick: (s: string) => void; watch?: string[]; embed?: boolean }) {
  const compact = full || embed; // chỉ biểu đồ (không có sổ lệnh/backtest/nút nhanh bên dưới)
  const stock = useStock(sym);
  const g = useGlobal();
  // Chỉ số (VNINDEX, VN30...): dựng dữ liệu "giả cổ phiếu" từ chỉ số realtime để header & nến cuối vẫn cập nhật
  const ixCode = INDEX_CODE[sym];
  const ix = ixCode ? g.indices.get(ixCode) : undefined;
  const ixLast = ix?.value, ixChg = ix?.chg, ixPc = ix?.chgPc;
  const st = useMemo(() => stock || (ixLast ? {
    s: sym, ex: 'INDEX', ref: ixLast - (ixChg || 0), ceil: Infinity, floor: 0, open: 0, last: ixLast, lastVol: 0, chg: ixChg || 0, chgPc: ixPc || 0,
    high: 0, low: 0, avg: 0, totVol: 0, b: [], a: [], fB: 0, fS: 0, room: 0, t: '', seq: 0, u: 0,
  } as any : undefined), [stock, sym, ixLast, ixChg, ixPc]);
  const isIndex = !!ixCode;
  const [search, setSearch] = useState<string | null>(null);
  // Gõ chữ/số khi đang xem biểu đồ => mở hộp tìm kiếm (giống TradingView/Fiant); Ctrl+K cũng mở
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (search !== null) return;
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearch(''); return; }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && /^[a-zA-Z0-9]$/.test(e.key)) { e.preventDefault(); setSearch(e.key.toUpperCase()); }
    };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [search]);
  const [res, setRes] = useState<string>(() => (RES.some(([k]) => k === lastRes()) ? lastRes() : '1D'));
  useEffect(() => { try { localStorage.setItem('chartRes', res); } catch { /* */ } }, [res]);
  const [ov, setOv] = useState(() => load('chartOv', PLAIN_OV));
  useEffect(() => saveLS('chartOv', ov), [ov]);
  const [osc, setOsc] = useState<string>(() => { try { return localStorage.getItem('osc') || 'rsi'; } catch { return 'rsi'; } });
  useEffect(() => { try { localStorage.setItem('osc', osc); } catch { /* */ } }, [osc]);
  const [inds, setInds] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('inds') || '[]'); } catch { return []; } });
  useEffect(() => saveLS('inds', inds), [inds]);
  const [indOpen, setIndOpen] = useState(false);
  const [chartType, setChartType] = useState<ChartType>(() => { try { return (localStorage.getItem('chartType') as ChartType) || 'candles'; } catch { return 'candles'; } });
  useEffect(() => { try { localStorage.setItem('chartType', chartType); } catch { /* */ } }, [chartType]);
  const [logScale, setLogScale] = useState(false);
  const [autoScale, setAutoScale] = useState(true);
  const [oscAuto, setOscAuto] = useState(true); // khung dưới: tự khớp thang giá với dữ liệu trên màn hình
  const [sideOpen, setSideOpen] = useState(() => { try { return localStorage.getItem('sideOpen') !== '0'; } catch { return true; } });
  useEffect(() => { try { localStorage.setItem('sideOpen', sideOpen ? '1' : '0'); } catch { /* */ } }, [sideOpen]);
  // Chú thích OHLC/MA cập nhật qua kho riêng => rê chuột & lệnh khớp KHÔNG dựng lại cả màn biểu đồ
  const hoverIdx = useRef<number | null>(null);
  const lgStore = useMemo(() => { let v = 0; const ls = new Set<() => void>(); return { get: () => v, sub: (f: () => void) => { ls.add(f); return () => ls.delete(f); }, bump: () => { v++; ls.forEach((f) => f()); } }; }, []);
  // Kích thước kéo giãn được: chiều cao khung dao động, bề rộng bảng phụ
  const [oscH, setOscH] = useState(() => { try { const v = localStorage.getItem('oscH'); return v === null ? 0 : +v || 0; } catch { return 0; } });
  useEffect(() => { try { localStorage.setItem('oscH', String(oscH)); } catch { /* */ } }, [oscH]);
  const [sideW, setSideW] = useState(() => { try { return +(localStorage.getItem('sideW') || 0) || 290; } catch { return 290; } });
  useEffect(() => { try { localStorage.setItem('sideW', String(sideW)); } catch { /* */ } }, [sideW]);
  const legendLines = useRef<{ label: string; color: string; values: (number | null)[] }[]>([]);
  const [symName, setSymName] = useState('');
  useEffect(() => { let dead = false; setSymName(''); loadSymbols().then((l: { s: string; name: string }[]) => { if (!dead) setSymName(l.find((x) => x.s === sym)?.name || ''); }); return () => { dead = true; }; }, [sym]);
  const pendingRange = useRef<string | null>(null);
  const [rangeKey, setRangeKey] = useState<string | null>(null);
  // ---- Replay (tua lại thị trường)
  const [replay, setReplay] = useState<{ mode: 'off' | 'select' | 'on'; idx: number; playing: boolean; speed: number }>({ mode: 'off', idx: 0, playing: false, speed: 1 });
  const replayRef = useRef(replay);
  replayRef.current = replay;
  // ---- Công cụ vẽ
  const [tool, setTool] = useState<Tool>('cursor');
  const [drawColor, setDrawColor] = useState(() => { try { return localStorage.getItem('drawColor') || '#2962ff'; } catch { return '#2962ff'; } });
  useEffect(() => { try { localStorage.setItem('drawColor', drawColor); } catch { /* */ } }, [drawColor]);
  const [magnet, setMagnet] = useState(false);
  const [keepTool, setKeepTool] = useState(false);
  const [hideDraw, setHideDraw] = useState(false);
  const [lockAll, setLockAll] = useState(false);
  const [drawings, setDrawingsRaw] = useState<Drawing[]>(() => loadDrawings(sym));
  // Lịch sử để hoàn tác (Ctrl+Z) mọi thao tác: vẽ, tẩy, xoá
  const drawHist = useRef<Drawing[][]>([]);
  const setDrawings = useCallback((fn: (d: Drawing[]) => Drawing[]) => setDrawingsRaw((cur) => {
    const next = fn(cur);
    if (next !== cur) { drawHist.current.push(cur); if (drawHist.current.length > 100) drawHist.current.shift(); }
    return next;
  }), []);
  const undoDraw = useCallback(() => { const prev = drawHist.current.pop(); if (prev) setDrawingsRaw(prev); }, []);
  useEffect(() => saveDrawings(sym, drawings), [sym, drawings]);
  const [selId, setSelId] = useState<string | null>(null);
  // đang vẽ dở: các điểm đã bấm + điểm theo con trỏ
  const pendingDraw = useRef<{ tool: string; pts: Pt[]; cur: Pt | null; downX?: number; downY?: number } | null>(null);
  const zoomBox = useRef<{ x0: number; x1: number } | null>(null);
  const hoverRef = useRef<string | null>(null);
  const drawCv = useRef<HTMLCanvasElement>(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');
  const [legend, setLegend] = useState<Partial<Record<string, number | null>>>({});
  const el = useRef<HTMLDivElement>(null);
  const redrawRef = useRef<() => void>(() => {});
  const el2 = useRef<HTMLDivElement>(null);
  const s = useRef<Record<string, any>>({});
  const bars = useRef<Bar[]>([]);
  const lastTot = useRef(0);
  const admin = isPro(); // SMC / Sóng thần / Footprint: quản trị viên + thành viên
  const fpOn = admin && feature('footprint'); // Footprint có thể bị tắt trên server để tiết kiệm băng thông
  const tmFeat = feature('trendma');
  const [smcS, setSmcS] = useState<SmcSettings>(() => ({ ...load('smc', SMC_UI_DEFAULTS), ...(admin ? {} : { enabled: false }) }));
  const [ema, setEma] = useState(() => load('emaCross', { enabled: false, showBt: false }));
  const [bt, setBt] = useState<BtOptions>(() => load('btOpts', BT_DEFAULTS as BtOptions));
  const [btRes, setBtRes] = useState<BtResult | null>(null);
  const [smcOpen, setSmcOpen] = useState(false);
  useEffect(() => saveLS('smc', smcS), [smcS]);
  // ---- Elliott Wave Analyzer Pro (Sóng thần)
  const [ewS, setEwS] = useState<EwOptions & { enabled: boolean }>(() => ({ ...load('ew', { ...EW_DEFAULTS, enabled: false }), ...(admin ? {} : { enabled: false }) }));
  useEffect(() => saveLS('ew', ewS), [ewS]);
  const [ewOpen, setEwOpen] = useState(false);
  const [ewRes, setEwRes] = useState<EwResult | null>(null);
  // ---- Chỉ báo "Theo xu hướng MA" — phái sinh, khung 5 phút (lọc theo xu hướng 4 giờ / ngày)
  const [tmS, setTmS] = useState(() => ({ ...TM_DEFAULTS, enabled: false, days: 120, ...load('tm', {}) }));
  useEffect(() => saveLS('tm', tmS), [tmS]);
  const [tmOpen, setTmOpen] = useState(false);
  const [indPop, setIndPop] = useState(false); // màn Giao dịch: chỉ báo gộp vào droplist
  const [tmRes, setTmRes] = useState<TrendRes | null>(null);
  const tmRef = useRef<TrendRes | null>(null);
  tmRef.current = tmS.enabled && res === '5' ? tmRes : null;
  const prevEw = useRef<EwResult | null>(null);
  const lastLegendAt = useRef(0);
  const legendFilled = useRef(false);
  const prevBtr = useRef<BtResult | null>(null);
  /** Khoảng trống bên phải biểu đồ: Sóng thần vẽ vùng MUA/BÁN & mục tiêu ra phía tương lai */
  const rightPad = () => (opts.current.ewS.enabled ? Math.round(opts.current.ewS.zoneWidth * 1.6) + 14 : 5);
  const ewHtf = useRef<{ sym: string; d: Bar[]; w: Bar[] }>({ sym: '', d: [], w: [] });
  useEffect(() => saveLS('emaCross', ema), [ema]);
  useEffect(() => saveLS('btOpts', { ...bt, end: undefined }), [bt]);
  const overlay = useRef<HTMLCanvasElement>(null);
  const drawState = useRef<{ smc: any; idx: Map<number, number>; fill: any; fp: FpDraw | null; ew?: EwResult | null }>({ smc: null, idx: new Map(), fill: null, fp: null });
  const [fpS, setFpS] = useState<FpSettings>(() => ({ ...load('fp', FP_UI_DEFAULTS), ...(fpOn ? {} : { enabled: false }) }));
  useEffect(() => saveLS('fp', fpS), [fpS]);
  const [fpOpen, setFpOpen] = useState(false);
  const [fpInfo, setFpInfo] = useState<{ n: number; est: number; days?: number; err?: string } | null>(null);
  const fpRaw = useRef<any>(null);
  const fpZoomed = useRef(false);
  const oscVis = oscH >= 40; // khung chỉ báo dưới đang thu gọn => không tính cho nhẹ
  const opts = useRef({ ov, osc, smcS, ema, bt, fpS, res, st, inds, chartType, ewS, sym, oscVis });
  opts.current = { ov, osc, smcS, ema, bt, fpS, res, st, inds, chartType, ewS, sym, oscVis };
  const drawRef = useRef({ drawings, hideDraw, selId, tool, lockAll, magnet, keepTool, drawColor });
  drawRef.current = { drawings, hideDraw, selId, tool, lockAll, magnet, keepTool, drawColor };
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  /** Ngữ cảnh toạ độ cho công cụ vẽ */
  const mkCtx = (): DCtx | null => {
    const x = s.current, cv = drawCv.current;
    if (!x.chart || !cv) return null;
    return { chart: x.chart, series: x.candle, tm: new TimeMap(bars.current.map((b) => b.time)), w: x.chart.timeScale().width(), h: cv.parentElement!.clientHeight - x.chart.timeScale().height(), closes: bars.current.map((b) => b.close), dark };
  };
  const redraw = useCallback(() => {
    const x = s.current;
    if (!overlay.current || !x.chart || x.dead) return;
    const d = drawState.current;
    drawOverlay(overlay.current, x.chart, x.candle, d.smc, opts.current.smcS, d.idx, d.fill, dark);
    if (d.fp) drawFootprint(overlay.current, x.chart, x.candle, d.fp, d.idx, dark);
    if (d.ew) drawEW(overlay.current, x.chart, x.candle, d.ew, dark);
    const tr = tmRef.current;
    if (tr && bars.current.length) drawEW(overlay.current, x.chart, x.candle, trendPrims(tr, bars.current) as any, dark);
    // ---- hình vẽ
    const cv = drawCv.current;
    if (cv) {
      const w = x.chart.timeScale().width(), h = cv.parentElement!.clientHeight - x.chart.timeScale().height();
      const dpr = window.devicePixelRatio || 1;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); cv.style.width = w + 'px'; cv.style.height = h + 'px'; }
      const ctx = cv.getContext('2d')!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
      const { drawings, hideDraw, selId } = drawRef.current;
      const c = mkCtx();
      if (c && !hideDraw) for (const dr of drawings) if (!dr.hidden) renderDrawing(ctx, dr, c, dr.id === selId, dr.id === hoverRef.current);
      const pd = pendingDraw.current;
      if (c && pd && pd.tool !== 'eraser' && pd.tool !== 'zoom') {
        const pts = pd.cur ? [...pd.pts, pd.cur] : pd.pts;
        if (pts.length) renderDrawing(ctx, { ...makeDrawing(pd.tool, pts, drawRef.current.drawColor, c), id: 'pending' }, c, true);
      }
      const zb = zoomBox.current;
      if (zb) { ctx.fillStyle = 'rgba(41,98,255,0.15)'; ctx.fillRect(Math.min(zb.x0, zb.x1), 0, Math.abs(zb.x1 - zb.x0), h); ctx.strokeStyle = '#2962ff'; ctx.strokeRect(Math.min(zb.x0, zb.x1), 0, Math.abs(zb.x1 - zb.x0), h); }
    }
  }, [dark]);

  // Tạo 2 biểu đồ: giá (+MA/BB/khối lượng) và dao động (RSI/MACD), đồng bộ trục thời gian
  useEffect(() => {
    const dark = matchMedia('(prefers-color-scheme: dark)').matches;
    const base = {
      autoSize: true,
      layout: { background: { color: 'transparent' }, textColor: dark ? '#c9d1d9' : '#333' },
      grid: { vertLines: { color: dark ? '#222a35' : '#eee' }, horzLines: { color: dark ? '#222a35' : '#eee' } },
      timeScale: { timeVisible: true, secondsVisible: false, lockVisibleTimeRangeOnResize: true },
    };
    const c = createChart(el.current!, { ...base, rightPriceScale: { scaleMargins: { top: 0.08, bottom: 0.22 } } });
    const c2 = createChart(el2.current!, { ...base, rightPriceScale: { minimumWidth: 60 } });
    c.priceScale('right').applyOptions({ minimumWidth: 60 });
    const x = s.current;
    x.candle = c.addCandlestickSeries({ upColor: C.up, downColor: C.down, borderVisible: false, wickUpColor: C.up, wickDownColor: C.down });
    x.vol = c.addHistogramSeries({ priceFormat: { type: 'volume' }, priceScaleId: 'v', lastValueVisible: false, priceLineVisible: false });
    c.priceScale('v').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    const ln = (color: string, extra = {}) => c.addLineSeries({ color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, ...extra });
    for (const m of MAS) x[m.k] = ln(m.color, { lineWidth: m.w });
    x.bbU = ln(C.bb, { lineStyle: LineStyle.Dashed }); x.bbL = ln(C.bb, { lineStyle: LineStyle.Dashed });
    x.barS = c.addBarSeries({ upColor: C.up, downColor: C.down, priceLineVisible: false, lastValueVisible: false, visible: false });
    x.lineS = c.addLineSeries({ color: '#2962ff', lineWidth: 2, priceLineVisible: false, lastValueVisible: false, visible: false });
    x.areaS = c.addAreaSeries({ lineColor: '#2962ff', topColor: 'rgba(41,98,255,0.35)', bottomColor: 'rgba(41,98,255,0.02)', lineWidth: 2, priceLineVisible: false, lastValueVisible: false, visible: false });
    x.emaF = ln('#00BCD4', { lineWidth: 2 }); x.emaS = ln('#FF9800', { lineWidth: 2 });
    // Khung dưới: 1 histogram + 3 đường dùng chung cho mọi chỉ báo dao động
    x.oscH = c2.addHistogramSeries({ priceLineVisible: false, lastValueVisible: false });
    x.oscL = [0, 1, 2].map(() => c2.addLineSeries({ lineWidth: 1, priceLineVisible: false }));
    x.oscLevels = [];
    x.indSeries = new Map();
    x.fpD = c2.addHistogramSeries({ priceLineVisible: false, lastValueVisible: false, priceScaleId: 'fpd' });
    c2.priceScale('fpd').applyOptions({ scaleMargins: { top: 0.55, bottom: 0 } });
    x.cvd = c2.addLineSeries({ color: '#f0b90b', lineWidth: 2, priceLineVisible: false });
    let syncing = false;
    const sync = (from: IChartApi, to: IChartApi) => from.timeScale().subscribeVisibleLogicalRangeChange((r) => {
      if (syncing || !r) return; syncing = true; to.timeScale().setVisibleLogicalRange(r); syncing = false;
    });
    sync(c, c2); sync(c2, c);
    x.chart = c; x.chart2 = c2; x.dead = false;
    // Chú thích O/H/L/C theo con trỏ
    let rafL = 0;
    c.subscribeCrosshairMove((param) => {
      cancelAnimationFrame(rafL);
      rafL = requestAnimationFrame(() => {
        if (!param.time || param.logical === undefined) { if (hoverIdx.current !== null) { hoverIdx.current = null; lgStore.bump(); } return; }
        const i = Math.round(param.logical as number);
        const ni = bars.current[i] ? i : null;
        if (ni !== hoverIdx.current) { hoverIdx.current = ni; lgStore.bump(); }
      });
    });
    c.subscribeClick((param) => {
      // Replay: chọn nến bắt đầu
      if (replayRef.current.mode === 'select' && param.logical !== undefined) {
        const idx = Math.max(1, Math.min(bars.current.length - 1, Math.round(param.logical as number)));
        setReplay((r) => ({ ...r, mode: 'on', idx, playing: false }));
        return;
      }
    });
    // Vẽ lại lớp SMC khi cuộn/zoom/đổi kích thước/kéo thang giá
    let raf = 0;
    const schedule = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => redrawRef.current()); };
    c.timeScale().subscribeVisibleLogicalRangeChange(schedule);
    c.timeScale().subscribeSizeChange(schedule);
    const box = el.current!;
    ['pointermove', 'wheel', 'pointerup', 'dblclick'].forEach((ev) => box.addEventListener(ev, schedule, { passive: true }));
    const ro = new ResizeObserver(schedule); ro.observe(box);
    return () => { ro.disconnect(); cancelAnimationFrame(raf); x.dead = true; c.remove(); c2.remove(); };
  }, []);

  /** Tính lại toàn bộ chỉ báo từ mảng nến và vẽ lại */
  const render = useCallback((fit = false) => {
    const rp = replayRef.current;
    const b = rp.mode === 'on' ? bars.current.slice(0, rp.idx + 1) : bars.current, x = s.current;
    if (!x.candle || x.dead) return;
    const { ov, osc, smcS, ema, bt, fpS, res: curRes, st: curSt } = opts.current;
    const closes = b.map((v) => v.close);
    // Smart Money Concepts (LuxAlgo)
    const smc = smcS.enabled && b.length > 10 ? computeSMC(b, { swingsLength: smcS.swingLength, internalConfluence: smcS.confluence }) : null;
    // EMA cross + backtest
    const btr = ema.enabled && b.length > 3 ? backtestEmaCross(b, bt) : null;
    const maVals = Object.fromEntries(MAS.map((m) => [m.k, sma(closes, m.n)])) as Record<MaKey, (number | null)[]>;
    const m20 = maVals.ma20, bb = bollinger(closes, 20, 2);
    const tc = smc && smcS.colorCandles ? (i: number) => (smc.internalTrendByBar[i] === 1 ? '#089981' : '#F23645') : null;
    const { chartType } = opts.current;
    const cb = chartType === 'ha' ? heikinAshi(b) : b;
    x.candle.setData(cb.map((v, i) => (tc ? { ...v, time: T(v.time), color: tc(i), wickColor: tc(i), borderColor: tc(i) } : { ...v, time: T(v.time) })));
    x.barS.applyOptions({ visible: chartType === 'bars' }); x.lineS.applyOptions({ visible: chartType === 'line' }); x.areaS.applyOptions({ visible: chartType === 'area' });
    x.barS.setData(chartType === 'bars' ? b.map((v) => ({ ...v, time: T(v.time) })) : []);
    x.lineS.setData(chartType === 'line' ? b.map((v) => ({ time: T(v.time), value: v.close })) : []);
    x.areaS.setData(chartType === 'area' ? b.map((v) => ({ time: T(v.time), value: v.close })) : []);
    x.emaF.setData(btr ? line(b, btr.emaFast) : []);
    x.emaS.setData(btr ? line(b, btr.emaSlow) : []);
    x.vol.setData(b.map((v) => ({ time: T(v.time), value: v.volume, color: v.close >= v.open ? C.up + '55' : C.down + '55' })));
    for (const m of MAS) x[m.k].setData(ov[m.k] ? line(b, maVals[m.k]) : []);
    x.bbU.setData(ov.bb ? line(b, bb.upper) : []); x.bbL.setData(ov.bb ? line(b, bb.lower) : []);
    // ---- Chỉ báo trên giá (danh mục ƒx): tạo/xoá series theo lựa chọn
    const { inds } = opts.current;
    const indLegend: Record<string, number | null> = {};
    const indRes = new Map<string, IndResult>();
    for (const def of INDICATORS.filter((d) => d.group === 'overlay')) {
      const on = inds.includes(def.id) && b.length > 1;
      let list: any[] | undefined = x.indSeries.get(def.id);
      if (!on) { if (list) { list.forEach((se) => x.chart.removeSeries(se)); x.indSeries.delete(def.id); } continue; }
      const r: IndResult = def.compute(b);
      indRes.set(def.id, r);
      if (!list) {
        list = r.lines.map((l) => x.chart.addLineSeries({
          color: l.color, lineWidth: l.width || 1, lineStyle: l.dashed ? LineStyle.Dashed : LineStyle.Solid, priceLineVisible: false, lastValueVisible: false,
          crosshairMarkerVisible: false, ...(l.dots ? { lineVisible: false, pointMarkersVisible: true, pointMarkersRadius: 1.5 } : {}),
        }));
        x.indSeries.set(def.id, list);
      }
      r.lines.forEach((l, k) => list![k].setData(line(b, l.values)));
      const lastV = r.lines[0].values[b.length - 1];
      indLegend[def.id] = lastV ?? r.lines[1]?.values[b.length - 1] ?? null;
    }
    // ---- Khung dưới (dao động)
    const oscDef = IND_BY_ID[osc];
    const oscR: IndResult | null = opts.current.oscVis && oscDef && oscDef.group === 'osc' && b.length > 1 ? oscDef.compute(b) : null;
    x.oscL.forEach((se: any, k: number) => {
      const l = oscR?.lines[k];
      se.applyOptions({ color: l?.color || '#888', lineWidth: l?.width || 1, visible: !!l });
      se.setData(l ? line(b, l.values) : []);
    });
    x.oscH.setData(oscR?.hist ? b.map((v, i) => (oscR.hist!.values[i] === null ? { time: T(v.time) } : { time: T(v.time), value: oscR.hist!.values[i]!, color: oscR.hist!.colors?.[i] })) : []);
    const lvKey = osc;
    if (x.oscLevelKey !== lvKey) {
      // đổi chỉ báo (MACD -> Stoch/RSI...): thang giá khác hẳn => luôn bật lại tự khớp
      x.chart2.priceScale('right').applyOptions({ autoScale: true });
      setOscAuto(true);
      x.oscLevels.forEach((pl: any) => x.oscL[0].removePriceLine(pl));
      x.oscLevels = (oscR?.levels || []).map((lv) => x.oscL[0].createPriceLine({ price: lv.v, color: lv.color, lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: true }));
      x.oscLevelKey = lvKey;
    }
    // ---- Footprint
    let fpd: FpDraw | null = null;
    const raw = fpRaw.current;
    if (fpS.enabled && raw && raw.symbol === sym && raw.tf === FP_TF[curRes] && raw.bars?.length) {
      const tick = tickOf(curSt?.ex || 'HOSE', raw.bars[raw.bars.length - 1].c);
      const row = fpS.rowTicks ? +(fpS.rowTicks * tick).toFixed(6) : autoRowSize(raw.bars, tick);
      const bars = analyzeFootprint(raw.bars, row, { ratio: fpS.ratio, stack: fpS.stack, minVol: fpS.minVol });
      fpd = { bars, row, tick, label: `${sym} ${RES_LABEL[curRes]}`, estimatedPct: raw.estimatedPct, s: fpS };
    }
    const fpIdx = new Map(b.map((v, i) => [v.time, i]));
    const cvdMap = new Map((fpd?.bars || []).map((fb) => [fb.t, fb]));
    x.cvd.setData(osc === 'cvd' ? b.map((v) => (cvdMap.has(v.time) ? { time: T(v.time), value: cvdMap.get(v.time)!.cvd } : { time: T(v.time) })) : []);
    x.fpD.setData(osc === 'cvd' ? b.map((v) => { const fb = cvdMap.get(v.time); return fb ? { time: T(v.time), value: fb.delta, color: fb.delta >= 0 ? C.up + '88' : C.down + '88' } : { time: T(v.time) }; }) : []);
    // Khi bật footprint: thang giá chỉ theo nến (bỏ qua MA/EMA/BB) để các ô giá đủ cao hiển thị số
    const autoscale = fpd ? { autoscaleInfoProvider: () => null } : { autoscaleInfoProvider: undefined };
    for (const k of [...MAS.map((m) => m.k), 'bbU', 'bbL', 'emaF', 'emaS']) x[k].applyOptions(autoscale);
    for (const list of x.indSeries.values()) for (const se of list) se.applyOptions(autoscale);
    const dimA = fpd && fpS.dim ? '40' : '';
    if (['bars', 'line', 'area'].includes(chartType)) x.candle.applyOptions({ upColor: 'rgba(0,0,0,0)', downColor: 'rgba(0,0,0,0)', wickUpColor: 'rgba(0,0,0,0)', wickDownColor: 'rgba(0,0,0,0)' });
    else x.candle.applyOptions({ upColor: C.up + dimA, downColor: C.down + dimA, wickUpColor: C.up + (dimA ? '99' : ''), wickDownColor: C.down + (dimA ? '99' : '') });
    if (fpd && !fpZoomed.current && b.length) {
      // phóng to để mỗi nến đủ rộng hiển thị số
      fpZoomed.current = true;
      const width = x.chart.timeScale().width() || 800;
      const nBars = Math.max(6, Math.floor(width / 96));
      const r = { from: b.length - nBars, to: b.length + 1 };
      // đặt cho cả 2 biểu đồ (giá & dao động) — tránh biểu đồ phụ đồng bộ ngược làm mất mức phóng to
      const apply = () => { if (x.dead) return; x.chart.timeScale().setVisibleLogicalRange(r); x.chart2.timeScale().setVisibleLogicalRange(r); };
      requestAnimationFrame(apply); setTimeout(apply, 150);
    }
    // Đánh dấu tín hiệu: giá đóng cửa cắt lên MA20 = MUA, cắt xuống = BÁN
    const marks: SeriesMarker<UTCTimestamp>[] = [];
    if (ov.signals) {
      for (let i = 1; i < b.length; i++) {
        if (crossUp(closes, m20, i)) marks.push({ time: T(b[i].time), position: 'belowBar', color: C.up, shape: 'arrowUp', text: 'MUA' });
        else if (crossDown(closes, m20, i)) marks.push({ time: T(b[i].time), position: 'aboveBar', color: C.down, shape: 'arrowDown', text: 'BÁN' });
      }
    }
    if (btr) {
      for (const sg of btr.signals) {
        marks.push(sg.side === 'BUY'
          ? { time: T(sg.time), position: 'belowBar', color: '#1B8112', shape: 'arrowUp', text: 'BUY' }
          : { time: T(sg.time), position: 'aboveBar', color: '#FF5733', shape: 'arrowDown', text: 'SELL' });
      }
    }
    marks.sort((p, q) => (p.time as number) - (q.time as number));
    x.candle.setMarkers(marks);
    // Sóng thần: dữ liệu khung Ngày/Tuần để chấm xu hướng đa khung (cắt theo nến cuối khi đang replay)
    let ew: EwResult | null = null;
    const { ewS } = opts.current;
    if (ewS.enabled && b.length > 20) {
      const lastT = b[b.length - 1].time, hv = ewHtf.current.sym === opts.current.sym ? ewHtf.current : { d: [], w: [] };
      const cut = (a: Bar[]) => a.filter((v) => v.time <= lastT);
      ew = computeEW(b, ewS, { d: curRes === '1D' ? b : cut(hv.d), w: curRes === '1W' ? b : cut(hv.w) });
    }
    if (ew || prevEw.current) { prevEw.current = ew; setEwRes(ew); }
    drawState.current = { smc, idx: fpIdx, fill: btr ? { fast: btr.emaFast, slow: btr.emaSlow } : null, fp: fpd, ew };
    if (btr || prevBtr.current) { prevBtr.current = btr; setBtRes(btr); } // chỉ dựng lại giao diện khi đang dùng backtest
    requestAnimationFrame(() => redrawRef.current());
    legendLines.current = [
      ...MAS.filter((m) => ov[m.k]).map((m) => ({ label: `MA${m.n}`, color: m.color, values: maVals[m.k] })),
      ...(ov.bb ? [{ label: 'BB trên', color: C.bb, values: bb.upper }, { label: 'BB dưới', color: C.bb, values: bb.lower }] : []),
      ...(btr ? [{ label: `EMA${bt.fast ?? ''}`, color: '#00BCD4', values: btr.emaFast }, { label: `EMA${bt.slow ?? ''}`, color: '#FF9800', values: btr.emaSlow }] : []),
      ...INDICATORS.filter((d) => indRes.has(d.id)).map((d) => {
        const r = indRes.get(d.id)!; return { label: d.short, color: r.lines[0].color || d.color || '#888', values: r.lines[0].values.map((v, i) => v ?? r.lines[1]?.values[i] ?? null) };
      }),
    ];
    const n = b.length - 1;
    const lg: Record<string, number | null> = { ...Object.fromEntries(MAS.map((m) => [m.k, maVals[m.k][n]])), ...indLegend, osc: oscR ? oscR.lines[0].values[n] : null };
    // chỉ cập nhật khi giá trị đổi (tránh dựng lại cả màn biểu đồ mỗi lệnh khớp)
    lgStore.bump(); // chú thích OHLC/MA trên biểu đồ: cập nhật ngay, rẻ
    // giá trị trên các nút MA/chỉ báo: tối đa 1 lần/giây và chỉ khi đổi
    const nowMs = Date.now();
    const lgReady = Object.values(lg).some((v) => v !== null && v !== undefined);
    if (fit || nowMs - lastLegendAt.current > 1000 || (lgReady && !legendFilled.current)) {
      lastLegendAt.current = nowMs; legendFilled.current = lgReady;
      setLegend((old) => { const ks = Object.keys(lg); return ks.length === Object.keys(old).length && ks.every((k) => old[k] === lg[k]) ? old : lg; });
    }
    if (fit) { x.chart.timeScale().fitContent(); }
  }, []);

  // Chữ chìm giữa biểu đồ (như TradingView/Fiant): "FPT, 1D"
  useEffect(() => {
    const c = s.current.chart; if (!c) return;
    const dk = matchMedia('(prefers-color-scheme: dark)').matches;
    c.applyOptions({ watermark: { visible: true, text: `${sym}, ${RES_SHORT[res]}`, fontSize: 72, fontStyle: '600', color: dk ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)', horzAlign: 'center', vertAlign: 'center' } });
  }, [sym, res]);
  redrawRef.current = redraw;
  useEffect(() => { render(); }, [ov, osc, smcS, ema, bt, fpS, inds, chartType, ewS, oscVis, render]);
  // Bật Sóng thần: nới khung nhìn sang phải để thấy vùng MUA/BÁN và mục tiêu
  useEffect(() => {
    const x = s.current, n = bars.current.length;
    if (!ewS.enabled || !x.chart || x.dead || !n) return;
    const r = x.chart.timeScale().getVisibleLogicalRange();
    if (r && r.to < n + rightPad() - 2) { const nr = { from: r.from, to: n + rightPad() }; x.chart.timeScale().setVisibleLogicalRange(nr); x.chart2.timeScale().setVisibleLogicalRange(nr); }
  }, [ewS.enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  // Theo xu hướng MA: tải tín hiệu + kiểm định từ server (20 giây/lần) — chỉ khung 5 phút
  const tmOn = tmFeat && tmS.enabled && st?.ex === 'PS' && res === '5';
  useEffect(() => {
    if (!tmOn) { setTmRes(null); return; }
    let dead = false;
    const { enabled: _e, days, ...opts } = tmS;
    const get = () => api<TrendRes>(`/vn30f/trendma?symbol=${sym}&days=${days}&opts=${encodeURIComponent(JSON.stringify(opts))}`)
      .then((r) => { if (!dead) { setTmRes(r); requestAnimationFrame(() => redrawRef.current()); } }).catch(() => {});
    get();
    const t = setInterval(() => { if (!document.hidden) get(); }, 30_000);
    return () => { dead = true; clearInterval(t); };
  }, [sym, tmOn, JSON.stringify(tmS)]); // eslint-disable-line react-hooks/exhaustive-deps
  // Sóng thần cần nến Ngày & Tuần (xu hướng đa khung) — tải khi bật, làm mới mỗi phút
  useEffect(() => {
    if (!ewS.enabled) return;
    let dead = false;
    const get = (r: string) => getCandles(sym, r).catch(() => [] as Bar[]);
    const loadHtf = () => Promise.all([get('1D'), get('1W')]).then(([d, w]) => { if (!dead) { ewHtf.current = { sym, d, w }; render(); } }).catch(() => {});
    loadHtf();
    const t = setInterval(() => { if (!document.hidden) loadHtf(); }, 5 * 60_000);
    return () => { dead = true; clearInterval(t); };
  }, [sym, ewS.enabled, render]);
  // Replay: render lại khi đổi vị trí; tự phát theo tốc độ
  useEffect(() => { render(); if (replay.mode === 'on') s.current.chart?.timeScale().scrollToRealTime(); }, [replay.mode, replay.idx, render]);
  useEffect(() => {
    if (replay.mode !== 'on' || !replay.playing) return;
    const t = setInterval(() => setReplay((r) => {
      if (r.idx >= bars.current.length - 1) return { ...r, playing: false };
      return { ...r, idx: r.idx + 1 };
    }), 1000 / replay.speed);
    return () => clearInterval(t);
  }, [replay.mode, replay.playing, replay.speed]);
  // LOG / AUTO
  useEffect(() => {
    const x = s.current; if (!x.chart) return;
    x.chart.priceScale('right').applyOptions({ mode: logScale ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal, autoScale });
  }, [logScale, autoScale]);
  useEffect(() => { s.current.chart2?.priceScale('right').applyOptions({ autoScale: oscAuto }); }, [oscAuto]);
  /** Khi người dùng kéo/cuộn thang giá, thư viện tự tắt chế độ tự khớp => cập nhật trạng thái nút A/AUTO */
  const syncAuto = useCallback(() => {
    requestAnimationFrame(() => {
      const x = s.current; if (!x.chart || x.dead) return;
      setAutoScale(x.chart.priceScale('right').options().autoScale);
      setOscAuto(x.chart2.priceScale('right').options().autoScale);
    });
  }, []);
  useEffect(() => {
    const evs = ['mouseup', 'touchend', 'wheel', 'dblclick'] as const;
    evs.forEach((e) => addEventListener(e, syncAuto, { capture: true, passive: true }));
    return () => evs.forEach((e) => removeEventListener(e, syncAuto, { capture: true }));
  }, [syncAuto]);
  /** Chọn khoảng thời gian: đổi khung phù hợp rồi phóng tới khoảng đó sau khi dữ liệu tải xong */
  const applyRange = useCallback((k: string) => {
    const x = s.current, b = bars.current;
    const r = RANGES.find((q) => q.k === k)!;
    if (!x.chart || !b.length) return;
    const now = Date.now() / 1000;
    let from: number;
    if (r.days === 'all') from = 0;
    else if (r.days === 'ytd') from = Date.UTC(new Date().getUTCFullYear(), 0, 1) / 1000;
    else if (r.days === 1) { const lastDay = Math.floor((b[b.length - 1].time + 7 * 3600) / 86400); from = lastDay * 86400 - 7 * 3600; } // phiên gần nhất
    else from = now - r.days * 86400;
    let i = b.findIndex((v) => v.time >= from); if (i < 0) i = 0;
    const range = { from: i - 0.5, to: b.length + 2 };
    x.chart.timeScale().setVisibleLogicalRange(range); x.chart2.timeScale().setVisibleLogicalRange(range);
  }, []);
  const chooseRange = (k: string) => {
    const r = RANGES.find((q) => q.k === k)!;
    setRangeKey(k);
    if (r.res !== res) { pendingRange.current = k; setRes(r.res); } else applyRange(k);
  };
  /** Chụp ảnh biểu đồ (kèm lớp SMC/footprint/hình vẽ) và tải về PNG */
  const screenshot = () => {
    const x = s.current; if (!x.chart) return;
    const base: HTMLCanvasElement = x.chart.takeScreenshot();
    const out = document.createElement('canvas'); out.width = base.width; out.height = base.height;
    const ctx = out.getContext('2d')!;
    ctx.fillStyle = getComputedStyle(document.body).backgroundColor || '#000'; ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(base, 0, 0);
    for (const cv of [overlay.current, drawCv.current]) if (cv && cv.width) ctx.drawImage(cv, 0, 0); // cùng tỷ lệ devicePixelRatio với ảnh chụp
    ctx.font = '600 14px system-ui, sans-serif'; ctx.fillStyle = '#888'; ctx.fillText(`${sym} · ${RES_LABEL[res]} · ${new Date().toLocaleString('vi-VN')}`, 10, 20);
    const a = document.createElement('a'); a.download = `${sym}_${res}_${Date.now()}.png`; a.href = out.toDataURL('image/png'); a.click();
  };
  useEffect(() => { redrawRef.current(); }, [drawings, hideDraw, selId, drawColor]);
  // khung dưới đang là CVD nhưng tắt footprint => về RSI
  useEffect(() => { if (osc === 'cvd' && !fpS.enabled) setOsc('rsi'); }, [osc, fpS.enabled]);

  /** Đặt lại biểu đồ: thang giá tự động + khung nhìn mặc định (≈120 nến gần nhất) */
  const resetView = useCallback(() => {
    const x = s.current, n = bars.current.length;
    if (!x.chart) return;
    x.chart.priceScale('right').applyOptions({ autoScale: true });
    x.chart2.priceScale('right').applyOptions({ autoScale: true });
    setAutoScale(true); setOscAuto(true);
    if (opts.current.fpS.enabled && FP_TF[opts.current.res] !== undefined) { fpZoomed.current = false; render(); return; }
    const r = { from: Math.max(0, n - 120), to: n + rightPad() };
    x.chart.timeScale().setVisibleLogicalRange(r); x.chart2.timeScale().setVisibleLogicalRange(r);
  }, [render]);

  // ---- Phím tắt: Alt+R đặt lại, Esc huỷ vẽ, Delete xoá hình đang chọn, Ctrl+Z hoàn tác
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
      if (e.altKey && e.key.toLowerCase() === 'r') { e.preventDefault(); resetView(); }
      else if (e.key === 'Escape' && replayRef.current.mode !== 'off') { e.preventDefault(); setReplay((r) => ({ ...r, mode: 'off', playing: false })); }
      else if (e.key === 'Enter' && pendingDraw.current && toolPts(pendingDraw.current.tool) === 'multi') { e.preventDefault(); finishMulti(); }
      else if (e.key === 'Escape' && (pendingDraw.current || drawRef.current.tool !== 'cursor' || drawRef.current.selId)) {
        e.preventDefault(); pendingDraw.current = null; zoomBox.current = null; setTool('cursor'); setSelId(null); redrawRef.current();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && drawRef.current.selId) {
        e.preventDefault(); const id = drawRef.current.selId; setDrawings((d) => d.filter((x) => x.id !== id)); setSelId(null);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undoDraw(); }
    };
    addEventListener('keydown', k, true);
    return () => removeEventListener('keydown', k, true);
  }, [resetView, undoDraw, setDrawings]);

  // ======================= CÔNG CỤ VẼ =======================
  /** Toạ độ màn hình -> (thời gian, giá); nam châm bắt dính OHLC */
  const toPt = useCallback((clientX: number, clientY: number, snap = drawRef.current.magnet): Pt | null => {
    const x = s.current, box = el.current; if (!x.chart || !box) return null;
    const r = box.getBoundingClientRect(), px = clientX - r.left, py = clientY - r.top;
    const li = x.chart.timeScale().coordinateToLogical(px), pr = x.candle.coordinateToPrice(py);
    if (li === null || pr === null) return null;
    const tm = new TimeMap(bars.current.map((b) => b.time));
    const idx = Math.round(li as number);
    let price = pr as number;
    const bar = bars.current[idx];
    if (snap && bar) price = [bar.open, bar.high, bar.low, bar.close].reduce((a, v) => (Math.abs(v - price) < Math.abs(a - price) ? v : a));
    return { t: tm.toTime(idx), p: +price.toFixed(4) };
  }, []);
  const finish = useCallback((d: Drawing) => {
    if (hasText(d.type) && d.type !== 'emoji' && !d.text) {
      const txt = prompt('Nội dung:', d.type === 'text' ? 'Ghi chú' : '');
      if (txt === null) { pendingDraw.current = null; redrawRef.current(); return; }
      d.text = txt;
    }
    setDrawings((list) => [...list, d]); setSelId(d.id); pendingDraw.current = null;
    if (!drawRef.current.keepTool) setTool('cursor');
  }, [setDrawings]);
  const finishMulti = useCallback(() => {
    const pd = pendingDraw.current, c = mkCtx();
    if (pd && c && pd.pts.length >= 2) finish(makeDrawing(pd.tool, pd.pts, drawRef.current.drawColor, c));
    else { pendingDraw.current = null; redrawRef.current(); }
  }, [finish]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Lớp vẽ (khi đang chọn công cụ): bấm điểm / kéo-thả / vẽ tự do / phóng to vùng / tẩy
  const onDrawDown = (e: React.PointerEvent) => {
    e.preventDefault();
    const c = mkCtx(); const pt = toPt(e.clientX, e.clientY); if (!c || !pt) return;
    const r = el.current!.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
    if (tool === 'eraser') { const hit = hitDrawing(drawings, px, py, c); if (hit) setDrawings((d) => d.filter((q) => q.id !== hit.d.id)); return; }
    if (tool === 'zoom') { zoomBox.current = { x0: px, x1: px }; (e.target as HTMLElement).setPointerCapture(e.pointerId); return; }
    const need = toolPts(tool);
    const pd = pendingDraw.current;
    if (need === 'free') { pendingDraw.current = { tool, pts: [pt], cur: null }; (e.target as HTMLElement).setPointerCapture(e.pointerId); return; }
    if (need === 1) { finish(makeDrawing(tool, [pt], drawColor, c)); return; }
    if (!pd) { pendingDraw.current = { tool, pts: [pt], cur: pt, downX: px, downY: py }; (e.target as HTMLElement).setPointerCapture(e.pointerId); redrawRef.current(); return; }
    pd.pts.push(pt);
    if (typeof need === 'number' && pd.pts.length >= need) finish(makeDrawing(tool, pd.pts.slice(0, need), drawColor, c));
    else redrawRef.current();
  };
  const onDrawMove = (e: React.PointerEvent) => {
    const r = el.current!.getBoundingClientRect();
    if (zoomBox.current) { zoomBox.current.x1 = e.clientX - r.left; redrawRef.current(); return; }
    const pd = pendingDraw.current; if (!pd) return;
    const pt = toPt(e.clientX, e.clientY); if (!pt) return;
    if (toolPts(pd.tool) === 'free') {
      const last = pd.pts[pd.pts.length - 1], c = mkCtx()!;
      const dx = (c.chart.timeScale().logicalToCoordinate(c.tm.toIndex(pt.t) as any) ?? 0) - (c.chart.timeScale().logicalToCoordinate(c.tm.toIndex(last.t) as any) ?? 0);
      const dy = (c.series.priceToCoordinate(pt.p) ?? 0) - (c.series.priceToCoordinate(last.p) ?? 0);
      if (Math.hypot(dx, dy) >= 3 || pt.t !== last.t) pd.pts.push(toPt(e.clientX, e.clientY, false)!);
    } else pd.cur = pt;
    redrawRef.current();
  };
  const onDrawUp = (e: React.PointerEvent) => {
    const c = mkCtx(); if (!c) return;
    if (zoomBox.current) {
      const zb = zoomBox.current; zoomBox.current = null;
      if (Math.abs(zb.x1 - zb.x0) > 8) {
        const ts = c.chart.timeScale(), a = ts.coordinateToLogical(Math.min(zb.x0, zb.x1)), b = ts.coordinateToLogical(Math.max(zb.x0, zb.x1));
        if (a !== null && b !== null) { ts.setVisibleLogicalRange({ from: a, to: b }); s.current.chart2.timeScale().setVisibleLogicalRange({ from: a, to: b }); }
      }
      if (!drawRef.current.keepTool) setTool('cursor');
      redrawRef.current(); return;
    }
    const pd = pendingDraw.current; if (!pd) return;
    const need = toolPts(pd.tool);
    if (need === 'free') { if (pd.pts.length >= 2) finish(makeDrawing(pd.tool, pd.pts, drawColor, c)); else { pendingDraw.current = null; redrawRef.current(); } return; }
    // kéo-thả công cụ 2 điểm: nhả chuột xa điểm đầu => hoàn tất ngay
    const r = el.current!.getBoundingClientRect();
    if (need === 2 && pd.pts.length === 1 && pd.cur && Math.hypot(e.clientX - r.left - (pd.downX ?? 0), e.clientY - r.top - (pd.downY ?? 0)) > 8) {
      finish(makeDrawing(pd.tool, [pd.pts[0], pd.cur], drawColor, c));
    }
  };

  // ---- Chế độ con trỏ: chọn, kéo di chuyển hình, kéo điểm neo, nhấp đúp sửa chữ
  useEffect(() => {
    const box = el.current; if (!box) return;
    let drag: { id: string; handle: number; start: Pt; orig: Drawing; moved: boolean } | null = null;
    let blockMouse = false;
    const local = (e: { clientX: number; clientY: number }) => { const r = box.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const hit = (e: { clientX: number; clientY: number }) => {
      const st = drawRef.current, c = mkCtx();
      if (!c || st.tool !== 'cursor' || st.hideDraw) return null;
      const { x, y } = local(e);
      if (x > c.w || y > c.h) return null;
      return hitDrawing(st.drawings, x, y, c, st.selId);
    };
    // bỏ qua các nút/khung nổi nằm trên biểu đồ (thanh sửa hình, bảng dư mua/bán...)
    const onUi = (e: Event) => !!(e.target as HTMLElement)?.closest?.('.draw-edit, .ps-panel, .ps-panel-min, button, select, input');
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || onUi(e)) return;
      const h = hit(e);
      if (!h) { if (drawRef.current.selId && drawRef.current.tool === 'cursor') setSelId(null); return; }
      e.stopPropagation(); e.preventDefault(); blockMouse = true;
      setSelId(h.d.id);
      const start = toPt(e.clientX, e.clientY, false);
      if (start && !h.d.locked && !drawRef.current.lockAll) drag = { id: h.d.id, handle: h.handle, start, orig: h.d, moved: false };
    };
    const blockIfDragging = (e: Event) => { if (blockMouse) { e.stopPropagation(); e.preventDefault(); } };
    const move = (e: PointerEvent) => {
      if (drag) {
        const c = mkCtx(); const pt = toPt(e.clientX, e.clientY, drag.handle >= 0 ? drawRef.current.magnet : false); if (!c || !pt) return;
        const nd = drag.handle >= 0 ? dragHandle(drag.orig, drag.handle, pt, c)
          : moveDrawing(drag.orig, Math.round(c.tm.toIndex(pt.t) - c.tm.toIndex(drag.start.t)), pt.p - drag.start.p, c);
        if (!drag.moved) { drag.moved = true; setDrawings((l) => l.map((d) => (d.id === nd.id ? nd : d))); }
        else setDrawingsRaw((l) => l.map((d) => (d.id === nd.id ? nd : d)));
        return;
      }
      if (e.buttons || onUi(e)) return;
      const h = hit(e);
      const id = h ? h.d.id : null;
      box.style.cursor = h ? (h.handle >= 0 ? 'grab' : 'move') : '';
      if (id !== hoverRef.current) { hoverRef.current = id; redrawRef.current(); }
    };
    const up = () => { drag = null; setTimeout(() => { blockMouse = false; }, 0); };
    const dbl = (e: MouseEvent) => {
      const h = hit(e); if (!h || !hasText(h.d.type)) return;
      e.stopPropagation();
      const txt = prompt('Nội dung:', h.d.text || '');
      if (txt !== null) setDrawings((l) => l.map((d) => (d.id === h.d.id ? { ...d, text: txt } : d)));
    };
    box.addEventListener('pointerdown', down, true);
    box.addEventListener('mousedown', blockIfDragging, true);
    box.addEventListener('touchstart', blockIfDragging, true);
    box.addEventListener('dblclick', dbl, true);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      box.removeEventListener('pointerdown', down, true); box.removeEventListener('mousedown', blockIfDragging, true);
      box.removeEventListener('touchstart', blockIfDragging, true); box.removeEventListener('dblclick', dbl, true);
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
    };
  }, [toPt, setDrawings]); // eslint-disable-line react-hooks/exhaustive-deps
  const selDrawing = drawings.find((d) => d.id === selId) || null;
  const patchSel = (patch: Partial<Drawing>) => selId && setDrawings((l) => l.map((d) => (d.id === selId ? { ...d, ...patch } : d)));

  /** Khôi phục bộ chỉ báo mặc định */
  const resetIndicators = () => {
    setOv(PLAIN_OV); setTmS({ ...tmS, enabled: false });
    setInds([]); setOsc('rsi'); setSmcS({ ...smcS, enabled: false }); setEwS({ ...ewS, enabled: false }); setFpS({ ...fpS, enabled: false }); setEma({ ...ema, enabled: false, showBt: false });
  };
  const builtins: BuiltIn[] = ([
    ...MAS.map((m) => ({ id: m.k, name: `MA ${m.n}`, desc: `Trung bình động đơn giản ${m.n} kỳ`, on: !!ov[m.k], toggle: () => setOv((o: any) => ({ ...o, [m.k]: !o[m.k] })), group: 'overlay' as const })),
    { id: 'bb', name: 'Bollinger Bands (20, 2)', desc: 'Dải biến động quanh MA20', on: !!ov.bb, toggle: () => setOv((o: any) => ({ ...o, bb: !o.bb })), group: 'overlay' },
    { id: 'sig', name: 'Tín hiệu MUA/BÁN cắt MA20', desc: 'Mũi tên khi giá đóng cửa cắt MA20', on: !!ov.signals, toggle: () => setOv((o: any) => ({ ...o, signals: !o.signals })), group: 'overlay' },
    { id: 'smc', name: 'Smart Money Concepts [LuxAlgo]', desc: 'BOS/CHoCH, Order Block, FVG, EQH/EQL, Premium/Discount', on: smcS.enabled, toggle: () => setSmcS((v) => ({ ...v, enabled: !v.enabled })), group: 'special' },
    { id: 'ew', name: 'Sóng thần (Elliott Wave Analyzer Pro)', desc: 'Sóng Elliott 1-5 / A-B-C / tam giác / WXY, vùng MUA-BÁN, mục tiêu, dừng lỗ, khuyến nghị', on: ewS.enabled, toggle: () => setEwS((v) => ({ ...v, enabled: !v.enabled })), group: 'special' },
    { id: 'fp', name: 'Footprint (Bid x Ask)', desc: 'KL mua/bán chủ động theo từng mức giá', on: fpS.enabled, toggle: () => setFpS((v) => ({ ...v, enabled: !v.enabled })), group: 'special' },
    { id: 'emax', name: `EMA cross ${bt.fast}/${bt.slow} BUY/SELL + Backtest`, desc: 'Chiến lược giao cắt EMA (che_trader)', on: ema.enabled, toggle: () => setEma((v: any) => ({ ...v, enabled: !v.enabled })), group: 'special' },
  ] as BuiltIn[]).filter((b) => (admin || !['smc', 'ew', 'fp'].includes(b.id)) && (fpOn || b.id !== 'fp'));

  // Tải dữ liệu footprint & cập nhật định kỳ (3s khung phút, 5s khung ngày)
  const fpAllowed = FP_TF[res] !== undefined;
  useEffect(() => {
    fpZoomed.current = false;
    if (!fpS.enabled || !fpAllowed) { fpRaw.current = null; setFpInfo(null); render(); return; }
    let dead = false;
    const tf = FP_TF[res];
    // Khung phút: các phiên trước (database) tải 1 lần + làm mới 10 phút/lần; phiên hôm nay cập nhật 3 giây/lần
    let hist: { bars: any[]; days: string[] } = { bars: [], days: [] };
    const nDays = Math.max(1, fpS.days || 1);
    const apply = (j: any) => {
      const first = j.bars[0]?.t ?? Infinity;
      fpRaw.current = { ...j, bars: [...hist.bars.filter((b) => b.t < first), ...j.bars] };
      setFpInfo({ n: fpRaw.current.bars.length, est: j.estimatedPct, days: tf === 86400 ? j.days : hist.days.length + (j.bars.length ? 1 : 0) });
      render();
    };
    let lastToday: any = null;
    const loadHist = () => (tf === 86400 || nDays <= 1 ? Promise.resolve() : fetch(`/api/footprint?symbol=${sym}&tf=${tf}&scope=hist&days=${nDays - 1}`).then((r) => r.json()).then((j) => {
      if (dead || j.error) return;
      hist = { bars: j.bars || [], days: j.days || [] };
      if (lastToday) apply(lastToday);
    }).catch(() => {}));
    const load = () => fetch(`/api/footprint?symbol=${sym}&tf=${tf}`).then((r) => r.json()).then((j) => {
      if (dead) return;
      if (j.error) { setFpInfo({ n: 0, est: 0, err: j.error }); return; }
      lastToday = j; apply(j);
    }).catch((e) => !dead && setFpInfo({ n: 0, est: 0, err: String(e) }));
    loadHist(); load();
    const t = setInterval(() => { if (!document.hidden) load(); }, tf === 86400 ? 10_000 : 3000);
    const th = setInterval(loadHist, 10 * 60_000);
    return () => { dead = true; clearInterval(t); clearInterval(th); };
  }, [sym, res, fpS.enabled, fpS.days, fpAllowed, render]);

  useEffect(() => {
    let dead = false;
    setErr(''); setLoading(true);
    getCandles(sym, res)
      .then((rows: Bar[]) => {
        if (dead) return;
        bars.current = rows; lastTot.current = 0; setLoading(false);
        const fpZoom = opts.current.fpS.enabled && FP_TF[res] !== undefined;
        render(!pendingRange.current && !fpZoom && rows.length <= 120); // chỉ fitContent khi ít nến (tránh vẽ 2 lần)
        // hiển thị khoảng ~120 nến gần nhất cho dễ nhìn
        if (pendingRange.current) { const k = pendingRange.current; pendingRange.current = null; requestAnimationFrame(() => applyRange(k)); }
        else if (opts.current.fpS.enabled && FP_TF[res] !== undefined) { fpZoomed.current = false; render(); } // footprint tự phóng to
        else if (rows.length > 120) {
          const r = { from: rows.length - 120, to: rows.length + rightPad() };
          s.current.chart.timeScale().setVisibleLogicalRange(r); s.current.chart2.timeScale().setVisibleLogicalRange(r);
        }
      })
      .catch((e) => { if (!dead) { setErr(String(e)); setLoading(false); } });
    return () => { dead = true; };
  }, [sym, res, render, applyRange]);

  // Cập nhật nến cuối theo từng lệnh khớp (giá tức thời); KL & nến mới được server đồng bộ 2–3 giây/lần bên dưới
  const pending = useRef(false);
  const schedRender = useCallback(() => { if (!pending.current) { pending.current = true; setTimeout(() => { pending.current = false; render(); }, 250); } }, [render]);
  useEffect(() => {
    const b = bars.current;
    if (!st || !st.last || !b.length) return;
    const now = Math.floor(Date.now() / 1000);
    let bar = b[b.length - 1];
    let append = false;
    if (res === '4H' || res === '1M') {
      // nến mới do server tạo (đồng bộ 2,5–5 giây/lần); ở đây chỉ cập nhật giá nến đang chạy
      if (res === '1M' && bar.time < monthStartOf(now)) return;
      if (res === '4H' && now - bar.time > 6 * 3600) return;
      bar = { ...bar, close: st.last, high: Math.max(bar.high, st.last), low: Math.min(bar.low, st.last) };
    } else if (res === '1D' || res === '1W') {
      const today = new Date((now + VN) * 1000).toISOString().slice(0, 10);
      const barDay = new Date((bar.time + VN) * 1000).toISOString().slice(0, 10);
      if (res === '1D' && today !== barDay && new Date((now + VN) * 1000).getUTCHours() >= 9) {
        bar = { time: Date.parse(today + 'T02:00:00Z') / 1000, open: st.open || st.last, high: st.last, low: st.last, close: st.last, volume: 0 };
        append = true;
      }
      if (res === '1W' && bar.time < weekStartOf(now)) return; // tuần mới: chờ server tạo nến tuần
      bar = { ...bar, close: st.last, high: Math.max(bar.high, st.high || st.last), low: Math.min(bar.low, st.low || st.last), volume: res === '1D' && !isIndex ? st.totVol : bar.volume };
    } else {
      const step = STEP[res];
      const bucket = Math.floor((now - (feed.clockSkew || 0) / 1000) / step) * step; // theo giờ server
      if (bucket > bar.time) { bar = { time: bucket, open: st.last, high: st.last, low: st.last, close: st.last, volume: 0 }; append = true; }
      else bar = { ...bar, close: st.last, high: Math.max(bar.high, st.last), low: Math.min(bar.low, st.last) };
    }
    if (append) b.push(bar); else b[b.length - 1] = bar;
    schedRender();
  }, [st, res, schedRender, isIndex]);

  // Đồng bộ phần nến gần đây từ server (nến dựng từ lệnh khớp / nến 1 phút): đúng OHLC & khối lượng, không bị trễ như API nến
  useEffect(() => {
    let dead = false;
    const intraday = !isDW(res);
    const sync = () => {
      const to = Math.floor(Date.now() / 1000);
      fetch(`/api/candles?symbol=${sym}&resolution=${res}&recent=1&to=${to}`).then((r) => r.json()).then((rows: Bar[] | { error: string }) => {
        if (dead || !Array.isArray(rows) || !rows.length) return;
        const b = bars.current; if (!b.length) return;
        const first = rows[0].time;
        // giữ phần cũ hơn, thay toàn bộ phần mới bằng dữ liệu server
        let i = b.length; while (i > 0 && b[i - 1].time >= first) i--;
        b.splice(i, b.length - i, ...rows);
        schedRender();
      }).catch(() => {});
    };
    const t = setInterval(() => { if (!document.hidden) sync(); }, intraday ? 3000 : 10_000);
    return () => { dead = true; clearInterval(t); };
  }, [sym, res, schedRender]);

  const quickAlert = async (type: string, value?: number) => {
    try {
      await api('/alerts', { method: 'POST', body: { sym, type, value: value ?? null, repeat: type.includes('CROSS') } });
      setMsg('✓ Đã tạo cảnh báo'); setTimeout(() => setMsg(''), 3000);
    } catch (e: any) { setMsg(e.message); }
  };

  const pc = (p: any) => (st ? priceClass(p, st) : '');
  const activeInd = MAS.filter((m) => ov[m.k]).length + (ov.bb ? 1 : 0) + (ov.signals ? 1 : 0) + inds.length + [smcS.enabled, ewS.enabled, tmOn, fpS.enabled, ema.enabled].filter(Boolean).length;
  const f2 = (v?: number | null) => (v === null || v === undefined ? '—' : v.toFixed(2));
  return (
    <div className={`detail${full ? ' full' : ''}${embed ? ' embed' : ''}`}>
      <div className="detail-head">
        <div>
          <button className="sym-btn" onClick={() => setSearch('')} title="Tìm mã khác (hoặc gõ chữ bất kỳ)">🔍 <b className="d-sym">{sym}</b></button> <span className="muted">{st?.ex === 'PS' ? `Phái sinh · HĐ ${st.code} · đáo hạn ${st.mat?.split('-').reverse().join('/')}` : isIndex ? 'Chỉ số' : st?.ex}</span>
          {st && <span className={`d-price ${pc(st.last)}`}>{isIndex ? st.last.toFixed(2) : fmtPrice(st.last || st.ref)} <small>{st.chg > 0 ? '+' : ''}{st.chg?.toFixed(2)} ({st.chgPc?.toFixed(2)}%)</small></span>}
          {embed && <>
            <select className="expand res-sel" value={res} onChange={(e) => setRes(e.target.value)} title="Khung thời gian">
              {RES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
            <button className={`expand ind-btn${indPop ? ' on' : ''}`} onClick={() => setIndPop((v) => !v)} title="Bật/tắt đường MA, Bollinger, SMC, Sóng thần, Footprint…">
              Chỉ báo{activeInd ? <b className="ind-n">{activeInd}</b> : null} ▾</button>
          </>}
        </div>
        <div>
          <select className="expand" value={chartType} onChange={(e) => setChartType(e.target.value as ChartType)} title="Kiểu biểu đồ">
            {CHART_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <button className="expand" onClick={() => setIndOpen(true)} title="Thêm/bớt chỉ báo kỹ thuật">ƒx Chỉ báo</button>
          <button className={`expand${replay.mode !== 'off' ? ' on' : ''}`} title="Replay: tua lại thị trường từ một nến bất kỳ để luyện tập"
            onClick={() => setReplay((r) => (r.mode === 'off' ? { ...r, mode: 'select', playing: false } : { ...r, mode: 'off', playing: false }))}>⏪ Replay</button>
          {full && <button className={`expand${sideOpen ? ' on' : ''}`} onClick={() => setSideOpen((v) => !v)} title="Bảng phụ: Danh mục · Khớp lệnh · Thông tin">☰ Bảng phụ</button>}
          <button className="expand" onClick={resetView} title="Đặt lại biểu đồ (Alt+R): khung nhìn & thang giá mặc định">⟲ Đặt lại</button>
          <button className="expand" title={full ? 'Thoát toàn màn hình (Esc)' : 'Mở rộng biểu đồ toàn màn hình'} onClick={onFull}>{full ? '🗗 Thu nhỏ' : '⛶ Toàn màn hình'}</button>
          {!compact && <button className="close" title={wide ? 'Thu hẹp khung' : 'Nới rộng khung'} onClick={onWide}>{wide ? '⇥' : '⇤'}</button>}
          {!embed && <button className="close" onClick={onClose}>✕</button>}
        </div>
      </div>
      {!embed && <div className="res-tabs">
        {RES.map(([k, label]) => <button key={k} className={res === k ? 'on' : ''} onClick={() => setRes(k)}>{label}</button>)}
      </div>}
      {embed && indPop && <div className="ind-pop-bg" onClick={() => setIndPop(false)} />}
      {(!embed || indPop) && <div className={`res-tabs ind${embed ? ' ind-pop' : ''}`}>
        {MAS.map((m) => (
          <button key={m.k} className={ov[m.k] ? 'on' : ''} onClick={() => setOv({ ...ov, [m.k]: !ov[m.k] })}
            title={legend[m.k] === null ? `Chưa đủ ${m.n} nến ở khung này` : `Trung bình ${m.n} phiên`}>
            <i style={{ background: m.color }} />MA{m.n} {ov[m.k] ? f2(legend[m.k]) : ''}
          </button>
        ))}
        <button className={ov.bb ? 'on' : ''} onClick={() => setOv({ ...ov, bb: !ov.bb })}><i style={{ background: C.bb }} />Bollinger</button>
        {inds.map((id) => IND_BY_ID[id] && (
          <button key={id} className="on chip" title={`${IND_BY_ID[id].desc} — bấm để tắt`} onClick={() => setInds((l) => l.filter((x) => x !== id))}>
            <i style={{ background: IND_BY_ID[id].color || '#888' }} />{IND_BY_ID[id].short} {f2(legend[id])} ✕
          </button>
        ))}
        <button className={ov.signals ? 'on' : ''} onClick={() => setOv({ ...ov, signals: !ov.signals })}>▲ Tín hiệu MA20</button>
        {admin && <>
        <button className={smcS.enabled ? 'on' : ''} onClick={() => setSmcS({ ...smcS, enabled: !smcS.enabled })}>◆ SMC</button>
        <button className="gear" onClick={() => setSmcOpen((v) => !v)} title="Cài đặt SMC">⚙</button>
        <button className={ewS.enabled ? 'on' : ''} onClick={() => setEwS({ ...ewS, enabled: !ewS.enabled })} title="Elliott Wave Analyzer Pro: nhận dạng sóng Elliott, vùng mua/bán, mục tiêu">🌊 Sóng thần</button>
        <button className="gear" onClick={() => setEwOpen((v) => !v)} title="Cài đặt Sóng thần">⚙</button>
        </>}
        {tmFeat && st?.ex === 'PS' && <>
          <button className={tmS.enabled ? 'on' : ''} title={res === '5' ? 'Theo xu hướng MA: vào lệnh khi giá 5 phút cắt MA20 CÙNG CHIỀU xu hướng khung lớn (4 giờ/Ngày), thoát khi cắt MA10; khung lớn không rõ xu hướng => CHỜ. Kèm kiểm định tỷ lệ thắng' : 'Chỉ báo dành cho khung 5 phút — bấm để chuyển sang 5 phút'}
            onClick={() => { const on = !tmS.enabled; setTmS({ ...tmS, enabled: on }); if (on) { if (res !== '5') setRes('5'); setOv((o: any) => ({ ...o, ma10: true, ma20: true })); } }}>🧭 Theo xu hướng MA</button>
          <button className="gear" onClick={() => setTmOpen((v) => !v)} title="Cài đặt Theo xu hướng MA">⚙</button>
        </>}
        {fpOn && <><button className={fpS.enabled ? 'on' : ''} disabled={!fpAllowed} title={fpAllowed ? 'Footprint: KL mua/bán chủ động theo từng mức giá' : 'Footprint không hỗ trợ khung Tuần'}
          onClick={() => setFpS({ ...fpS, enabled: !fpS.enabled })}>👣 Footprint</button>
        <button className="gear" onClick={() => setFpOpen((v) => !v)} title="Cài đặt Footprint">⚙</button></>}
        <button className={ema.enabled ? 'on' : ''} onClick={() => setEma({ ...ema, enabled: !ema.enabled })}><i style={{ background: '#00BCD4' }} />EMA {bt.fast}/{bt.slow} BUY/SELL</button>
        {ema.enabled && !compact && <button className={ema.showBt ? 'on' : ''} onClick={() => setEma({ ...ema, showBt: !ema.showBt })}>📈 Backtest</button>}
      </div>}
      {fpOn && fpOpen && (
        <div className="smc-panel">
          <div className="smc-grid">
            <label>Hiển thị <select value={fpS.mode} onChange={(e) => setFpS({ ...fpS, mode: e.target.value as FpSettings['mode'], enabled: true })}>
              <option value="bidask">Bid x Ask</option><option value="delta">Delta</option><option value="volume">Volume profile</option></select></label>
            <label>Bước giá/dòng <select value={fpS.rowTicks} onChange={(e) => setFpS({ ...fpS, rowTicks: +e.target.value })}>
              {[0, 1, 2, 5, 10, 20, 50].map((n) => <option key={n} value={n}>{n ? `${n} tick` : 'Tự động'}</option>)}</select></label>
            <label>Tỷ lệ imbalance <select value={fpS.ratio} onChange={(e) => setFpS({ ...fpS, ratio: +e.target.value })}>
              {[1.5, 2, 2.5, 3, 4, 5].map((n) => <option key={n} value={n}>{n * 100}%</option>)}</select></label>
            <label>Stacked ≥ <input type="number" min={2} max={6} value={fpS.stack} onChange={(e) => setFpS({ ...fpS, stack: Math.max(2, +e.target.value) })} /> dòng</label>
            <label title="Khung phút: số phiên hiển thị footprint (phiên trước lấy từ database — chỉ VN30F được thu thập liên tục)">Số phiên (khung phút) <select value={fpS.days || 1} onChange={(e) => setFpS({ ...fpS, days: +e.target.value })}>
              {[1, 2, 3, 5, 10].map((n) => <option key={n} value={n}>{n === 1 ? 'Hôm nay' : n === 5 ? '5 phiên (1 tuần)' : `${n} phiên`}</option>)}</select></label>
            <label>KL tối thiểu <input type="number" min={0} step={100} value={fpS.minVol} onChange={(e) => setFpS({ ...fpS, minVol: Math.max(0, +e.target.value) })} /></label>
            {([['poc', 'POC (giá KL lớn nhất)'], ['stacks', 'Vùng stacked imbalance'], ['markers', 'Nhãn UA / EX / AB / Δ phân kỳ'], ['summary', 'Delta & KL dưới mỗi nến'], ['dim', 'Làm mờ nến']] as [keyof FpSettings, string][]).map(([k, l]) => (
              <label key={k}><input type="checkbox" checked={!!fpS[k]} onChange={(e) => setFpS({ ...fpS, [k]: e.target.checked })} /> {l}</label>
            ))}
          </div>
          <div className="muted note">
            {fpInfo?.err ? <span className="c-down">Lỗi: {fpInfo.err}</span> : fpInfo ? <>
              {fpInfo.n} nến có dữ liệu{fpInfo.days ? ` trong ${fpInfo.days} phiên` : ''}{res === '1D' ? ' (lịch sử khung ngày được lưu dần mỗi phiên từ khi chạy hệ thống)' : st?.ex === 'PS' ? ' (phiên trước lấy từ database, lưu dần từ khi kết nối)' : ' (cổ phiếu: khung phút chỉ có phiên hôm nay)'}.
              {fpInfo.est ? ` Dữ liệu ƯỚC LƯỢNG ${fpInfo.est}% (VN30F: suy chiều mua/bán từ giá chào).` : ' Dữ liệu từng lệnh khớp thật từ sàn (VPS).'}
            </> : 'Bật 👣 Footprint để tải dữ liệu.'}
            {' '}Bid = bán chủ động, Ask = mua chủ động. UA = phiên đấu giá chưa hoàn tất, EX = cạn kiệt, AB = hấp thụ, ▲Δ/▼Δ = phân kỳ delta. Phóng to biểu đồ để xem số.
          </div>
        </div>
      )}
      {tmFeat && tmOpen && st?.ex === 'PS' && (
        <div className="smc-panel">
          <div className="smc-grid">
            <label title="Khung lớn dùng để xác định xu hướng chung. TĂNG khi giá > MA20 và MA10 > MA20 (đã đóng nến); GIẢM ngược lại; còn lại = sideway => CHỜ">Xu hướng chung <select value={tmS.trend} onChange={(e) => setTmS({ ...tmS, trend: e.target.value as typeof tmS.trend, enabled: true })}>
              {(Object.keys(TREND_LABEL) as (keyof typeof TREND_LABEL)[]).map((k) => <option key={k} value={k}>{TREND_LABEL[k]}</option>)}</select></label>
            <label>Vào lệnh khi cắt MA <input type="number" min={5} max={50} value={tmS.entryMa} onChange={(e) => setTmS({ ...tmS, entryMa: Math.max(5, +e.target.value) })} /></label>
            <label>Thoát lệnh khi cắt MA <input type="number" min={3} max={50} value={tmS.exitMa} onChange={(e) => setTmS({ ...tmS, exitMa: Math.max(3, +e.target.value) })} /></label>
            <label title="LONG chỉ khi MA10 > MA20 khung 5 phút (SHORT ngược lại) — bỏ các lần cắt lên yếu"><input type="checkbox" checked={tmS.align5} onChange={(e) => setTmS({ ...tmS, align5: e.target.checked })} /> 5 phút đồng pha (MA10 so MA20)</label>
            <label title="MA20 khung 5 phút phải dốc cùng chiều so với N nến trước (0 = bỏ qua)">Độ dốc MA20 qua <input type="number" min={0} max={20} value={tmS.slope} onChange={(e) => setTmS({ ...tmS, slope: Math.max(0, +e.target.value) })} /> nến</label>
            <label title="Dừng lỗ cứng = giá vào ∓ N × ATR(14) khung 5 phút (0 = không dùng)">Dừng lỗ <input type="number" min={0} max={5} step={0.5} value={tmS.stopAtr} onChange={(e) => setTmS({ ...tmS, stopAtr: Math.max(0, +e.target.value) })} /> × ATR</label>
            <label><input type="checkbox" checked={tmS.exitOnFlip} onChange={(e) => setTmS({ ...tmS, exitOnFlip: e.target.checked })} /> Thoát khi xu hướng khung lớn đổi</label>
            <label><input type="checkbox" checked={tmS.sessionExit} onChange={(e) => setTmS({ ...tmS, sessionExit: e.target.checked })} /> Đóng vị thế cuối mỗi phiên</label>
            <label title="Phí + thuế + trượt giá khứ hồi trừ vào mỗi lệnh khi kiểm định">Phí (điểm/lệnh) <input type="number" min={0} max={3} step={0.1} value={tmS.feePts} onChange={(e) => setTmS({ ...tmS, feePts: +e.target.value })} /></label>
            <button onClick={() => setTmS({ ...TM_DEFAULTS, enabled: tmS.enabled, days: tmS.days })}>↺ Mặc định</button>
          </div>
          <div className="muted note">Mặc định là cấu hình ổn định nhất khi kiểm định 1 năm VN30F1M (dò tham số trên 7 tháng đầu, kiểm tra trên 5 tháng sau). Nhãn CHỜ = có cắt MA20 nhưng ngược/không rõ xu hướng khung lớn nên bỏ qua. Không phải khuyến nghị đầu tư.</div>
        </div>
      )}
      {admin && ewOpen && (
        <div className="smc-panel">
          <div className="smc-grid">
            <label title="Gốc (mặc định): giống hệt Ahmad PRO trên TradingView. Cải tiến: xác nhận đáy sớm, vùng mua/dừng lỗ/mục tiêu neo vào đáy sóng, không mua đuổi">Thuật toán <select value={ewS.mode || 'original'} onChange={(e) => setEwS({ ...ewS, mode: e.target.value as EwOptions['mode'], enabled: true })}>
              <option value="original">Gốc (như TradingView) — mặc định</option><option value="enhanced">Cải tiến (tín hiệu sớm)</option></select></label>
            {ewS.mode !== 'original' && <>
              <label title="Xác nhận đáy/đỉnh tạm khi giá đã đảo chiều ≥ N × ATR (nhỏ = sớm hơn nhưng dễ sai hơn)">Xác nhận sớm (×ATR) <input type="number" min={0.5} max={4} step={0.5} value={ewS.earlyAtr} onChange={(e) => setEwS({ ...ewS, earlyAtr: Math.max(0.5, +e.target.value) })} /></label>
              <label title="Độ cao vùng mua tính từ đáy sóng">Vùng mua (×ATR) <input type="number" min={0.5} max={3} step={0.5} value={ewS.zoneAtr} onChange={(e) => setEwS({ ...ewS, zoneAtr: Math.max(0.5, +e.target.value) })} /></label>
              <label title="Dừng lỗ = đáy sóng − N × ATR">Dừng lỗ dưới đáy (×ATR) <input type="number" min={0.5} max={3} step={0.5} value={ewS.stopAtr} onChange={(e) => setEwS({ ...ewS, stopAtr: Math.max(0.5, +e.target.value) })} /></label>
            </>}
            <label><input type="checkbox" checked={ewS.useLeverage} onChange={(e) => setEwS({ ...ewS, useLeverage: e.target.checked, enabled: true })} /> ⚡ Long/Short (phái sinh)</label>
            <label>Đòn bẩy (x) <input type="number" min={1} max={20} step={0.5} value={ewS.leverageX} onChange={(e) => setEwS({ ...ewS, leverageX: Math.max(1, +e.target.value) })} /></label>
            <label>Rủi ro/lệnh (%) <input type="number" min={0.5} max={10} step={0.5} value={ewS.riskPct} onChange={(e) => setEwS({ ...ewS, riskPct: Math.max(0.5, +e.target.value) })} /></label>
            <label>Độ dài pivot <input type="number" min={2} max={50} value={ewS.pivotLen} onChange={(e) => setEwS({ ...ewS, pivotLen: Math.min(50, Math.max(2, +e.target.value)) })} /></label>
            <label>Sóng tối thiểu (%) <input type="number" min={0.1} max={5} step={0.1} value={ewS.minWavePct} onChange={(e) => setEwS({ ...ewS, minWavePct: Math.max(0.1, +e.target.value) })} /></label>
            <label>Độ rộng vùng (nến) <input type="number" min={5} max={60} value={ewS.zoneWidth} onChange={(e) => setEwS({ ...ewS, zoneWidth: Math.min(60, Math.max(5, +e.target.value)) })} /></label>
            {([['showImp', 'Sóng đẩy 1-2-3-4-5'], ['showZig', 'Zigzag A-B-C'], ['showFlt', 'Flat'], ['showTri', 'Tam giác A-B-C-D-E'], ['showDia', 'Diagonal'], ['showCpx', 'Phức hợp W-X-Y'],
              ['showCorr', 'Khung vùng điều chỉnh'], ['showSig', 'Tín hiệu giao dịch'], ['showZones', 'Vùng MUA / BÁN'], ['showTargets', 'Mục tiêu'], ['showFib', 'Fibonacci thoái lui'],
              ['showLns', 'Đường nối sóng'], ['showPnl', 'Bảng thông tin'], ['showTADetail', 'Chi tiết kỹ thuật trong bảng']] as [keyof EwOptions, string][]).map(([k, l]) => (
              <label key={k}><input type="checkbox" checked={!!ewS[k]} onChange={(e) => setEwS({ ...ewS, [k]: e.target.checked, enabled: true })} /> {l}</label>
            ))}
          </div>
          <div className="muted note">Sóng thần — dựa trên "Elliott Wave Analyzer Pro", port từ Pine Script, giấy phép Mozilla Public License 2.0. Sóng chỉ được xác nhận sau {ewS.pivotLen} nến (pivot) nên mẫu sóng có thể thay đổi khi có nến mới. Không phải khuyến nghị đầu tư.</div>
        </div>
      )}
      {admin && smcOpen && (
        <div className="smc-panel">
          <div className="smc-grid">
            <label>Chế độ <select value={smcS.mode} onChange={(e) => setSmcS({ ...smcS, mode: e.target.value as SmcSettings['mode'] })}><option value="Historical">Historical</option><option value="Present">Present</option></select></label>
            <label>Độ dài swing <input type="number" min={10} max={200} value={smcS.swingLength} onChange={(e) => setSmcS({ ...smcS, swingLength: Math.max(10, +e.target.value) })} /></label>
            {SMC_OPTS.map(([k, label]) => (
              <label key={k}><input type="checkbox" checked={!!smcS[k]} onChange={(e) => setSmcS({ ...smcS, [k]: e.target.checked, enabled: true })} /> {label}</label>
            ))}
            <label>Số OB nội bộ <input type="number" min={1} max={20} value={smcS.internalOBCount} onChange={(e) => setSmcS({ ...smcS, internalOBCount: +e.target.value })} /></label>
            <label>Số OB swing <input type="number" min={1} max={20} value={smcS.swingOBCount} onChange={(e) => setSmcS({ ...smcS, swingOBCount: +e.target.value })} /></label>
          </div>
          <div className="muted note">Smart Money Concepts © LuxAlgo — giấy phép CC BY-NC-SA 4.0 (chỉ dùng phi thương mại).</div>
        </div>
      )}
      <div className="chart-area">
      <DrawToolbar tool={tool} setTool={(t) => { pendingDraw.current = null; setTool(t); if (t !== 'cursor') setSelId(null); }}
        magnet={magnet} setMagnet={setMagnet} keep={keepTool} setKeep={setKeepTool} hidden={hideDraw} setHidden={setHideDraw}
        lockAll={lockAll} setLockAll={setLockAll}
        count={drawings.length} canUndo={drawHist.current.length > 0} onUndo={undoDraw}
        onClear={() => { if (confirm(`Xoá ${drawings.length} hình vẽ của ${sym}?`)) setDrawings(() => []); }} onReset={resetView} />
      <div className="charts">
      <div className="chart" ref={el}>
        <canvas ref={overlay} className="overlay" />
        <canvas ref={drawCv} className={`draw-layer${tool !== 'cursor' ? ' active' : ''}${tool === 'eraser' ? ' eraser' : ''}`}
          onPointerDown={onDrawDown} onPointerMove={onDrawMove} onPointerUp={onDrawUp} onDoubleClick={() => toolPts(tool) === 'multi' && finishMulti()} />
        {selDrawing && tool === 'cursor' && !hideDraw && (
          <DrawEditBar d={selDrawing} onChange={(p) => { patchSel(p); if (p.color) setDrawColor(p.color); }} canFill={canFill(selDrawing.type)} canExtend={canExtend(selDrawing.type)} hasText={hasText(selDrawing.type)}
            onDelete={() => { setDrawings((l) => l.filter((d) => d.id !== selDrawing.id)); setSelId(null); }}
            onClone={() => { const c = mkCtx(); if (!c) return; const nd = { ...moveDrawing(selDrawing, 3, 0, c), id: Math.random().toString(36).slice(2), locked: false }; setDrawings((l) => [...l, nd]); setSelId(nd.id); }} />
        )}
        {st?.ex === 'PS' && <PsPanel st={st} vn30={g.indices.get('11')?.value} />}
        {tmOn && tmRes && <TrendPanel r={tmRes} onDays={(d) => setTmS({ ...tmS, days: d })} />}
        {ewRes && ewS.showPnl && <EwPanel r={ewRes} offsetTop={st?.ex === 'PS' ? 170 : 0} />}
        <LiveLegend store={lgStore} get={() => hoverIdx.current ?? (replayRef.current.mode === 'on' ? replayRef.current.idx : bars.current.length - 1)} bars={bars} lines={legendLines}
          res={res} sym={sym} name={symName} ex={st?.ex === 'PS' ? 'Phái sinh' : isIndex ? 'Chỉ số' : st?.ex || ''} />
        {replay.mode === 'select' && <div className="draw-hint">⏪ Bấm vào nến để bắt đầu replay từ đó — các nến sau sẽ bị ẩn · Esc/⏪ để huỷ</div>}
        {tool !== 'cursor' && <div className="draw-hint">{toolName(tool)} — {tool === 'eraser' ? 'bấm vào hình cần xoá' : tool === 'zoom' ? 'kéo chọn khoảng thời gian cần phóng to'
          : toolPts(tool) === 'multi' ? 'bấm từng điểm, nhấp đúp hoặc Enter để kết thúc' : toolPts(tool) === 'free' ? 'giữ chuột và vẽ' : toolPts(tool) === 1 ? 'bấm 1 điểm'
          : toolPts(tool) === 2 ? 'bấm 2 điểm (hoặc kéo-thả)' : `bấm ${toolPts(tool)} điểm (${(pendingDraw.current?.pts.length || 0)}/${toolPts(tool)})`} · Esc để huỷ</div>}
        {err && <div className="err">Không tải được biểu đồ: {err}</div>}
        {loading && !err && <div className="chart-loading"><i />Đang tải {sym} · {RES_LABEL[res]}…</div>}
      </div>
      <Splitter dir="h" onDrag={(d) => setOscH((h) => Math.max(0, Math.min(700, h - d)))} onReset={() => setOscH(140)} onEnd={() => requestAnimationFrame(() => redrawRef.current())}
        title="Kéo để chỉnh chiều cao khung chỉ báo dưới · nhấp đúp để đặt lại" />
      <div className="res-tabs ind osc-bar">
        <select value={osc} onChange={(e) => setOsc(e.target.value)} title="Chỉ báo khung dưới">
          {INDICATORS.filter((d) => d.group === 'osc').map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          {fpS.enabled && fpAllowed && <option value="cvd">Delta & CVD (Footprint)</option>}
        </select>
        {osc !== 'cvd' && <span className="muted">{f2(legend.osc)}</span>}
        {['rsi', 'macd', 'stoch', 'adx'].map((id) => <button key={id} className={osc === id ? 'on' : ''} onClick={() => setOsc(id)}>{IND_BY_ID[id].short}</button>)}
        <button className="osc-toggle" onClick={() => setOscH((h) => (h < 40 ? 140 : 0))} title={oscH < 40 ? 'Hiện khung chỉ báo dưới' : 'Thu gọn khung chỉ báo dưới'}>{oscH < 40 ? '▴' : '▾'}</button>
      </div>
      <div className="chart osc" ref={el2} style={{ height: oscH, flex: `0 0 ${oscH}px`, display: oscH < 40 ? 'none' : undefined }}>
        <button className={`osc-auto${oscAuto ? ' on' : ''}`} onClick={() => setOscAuto((v) => !v)}
          title={oscAuto ? 'Tự động (khớp dữ liệu với màn hình) — đang bật' : 'Bấm để tự động khớp thang giá với dữ liệu trên màn hình'}>A</button>
      </div>
      <div className="chart-foot">
        {replay.mode === 'on' ? (
          <div className="replay-ctl">
            <b>⏪ Replay</b>
            <button onClick={() => setReplay((r) => ({ ...r, idx: Math.max(1, r.idx - 1), playing: false }))} title="Lùi 1 nến">⏮</button>
            <button onClick={() => setReplay((r) => ({ ...r, playing: !r.playing }))} title="Phát / Dừng">{replay.playing ? '⏸' : '▶'}</button>
            <button onClick={() => setReplay((r) => ({ ...r, idx: Math.min(bars.current.length - 1, r.idx + 1), playing: false }))} title="Tiến 1 nến">⏭</button>
            <select value={replay.speed} onChange={(e) => setReplay((r) => ({ ...r, speed: +e.target.value }))}>{[1, 2, 3, 5, 10].map((v) => <option key={v} value={v}>{v}x</option>)}</select>
            <span className="muted">{bars.current[replay.idx] ? new Date((bars.current[replay.idx].time + VN) * 1000).toISOString().slice(0, 16).replace('T', ' ') : ''} · {replay.idx + 1}/{bars.current.length}</span>
            <button onClick={() => setReplay((r) => ({ ...r, mode: 'select', playing: false }))}>Chọn lại</button>
            <button onClick={() => setReplay((r) => ({ ...r, mode: 'off', playing: false }))} title="Thoát replay">✕</button>
          </div>
        ) : (
          <div className="ranges">{RANGES.map((r) => <button key={r.k} className={rangeKey === r.k ? 'on' : ''} onClick={() => chooseRange(r.k)}>{r.k}</button>)}</div>
        )}
        <div className="foot-right">
          <span className="muted">{bars.current.length} nến · giờ VN (UTC+7)</span>
          <button onClick={screenshot} title="Chụp ảnh biểu đồ (PNG)">📷</button>
          <button className={autoScale ? 'on' : ''} onClick={() => setAutoScale((v) => !v)} title="Tự co giãn thang giá">AUTO</button>
          <button className={logScale ? 'on' : ''} onClick={() => setLogScale((v) => !v)} title="Thang giá logarit">LOG</button>
        </div>
      </div>
      </div>
      {full && sideOpen && <Splitter dir="v" onDrag={(d) => setSideW((w) => Math.max(200, Math.min(640, w - d)))} onReset={() => setSideW(290)} onEnd={() => requestAnimationFrame(() => redrawRef.current())}
        title="Kéo để chỉnh bề rộng bảng phụ · nhấp đúp để đặt lại" />}
      {full && sideOpen && <SidePanel sym={sym} watch={watch} onPick={onPick} width={sideW} />}
      </div>
      {!compact && ema.enabled && ema.showBt && <Backtest res={btRes} opts={bt} onChange={setBt} intraday={!isDW(res)} />}
      {!compact && !isIndex && <div className="quick">
        <button onClick={() => quickAlert('MA20_CROSS_UP')}>🔔 Báo khi cắt lên MA20</button>
        {st?.last ? <button onClick={() => quickAlert('PRICE_GTE', +(st.last * 1.03).toFixed(2))}>🔔 Giá ≥ {(st.last * 1.03).toFixed(2)} (+3%)</button> : null}
        {st?.last ? <button onClick={() => quickAlert('PRICE_LTE', +(st.last * 0.97).toFixed(2))}>🔔 Giá ≤ {(st.last * 0.97).toFixed(2)} (−3%)</button> : null}
        <span className="muted">{msg}</span>
      </div>}
      {st && !compact && !isIndex && (
        <div className="detail-grid">
          <table className="book">
            <thead><tr><th>KL mua</th><th>Giá mua</th><th>Giá bán</th><th>KL bán</th></tr></thead>
            <tbody>
              {[0, 1, 2].map((i) => (
                <tr key={i}>
                  <td className={pc(st.b[i]?.[0])}>{fmtVol(st.b[i]?.[1])}</td>
                  <td className={pc(st.b[i]?.[0])}>{fmtPrice(st.b[i]?.[0])}</td>
                  <td className={pc(st.a[i]?.[0])}>{fmtPrice(st.a[i]?.[0])}</td>
                  <td className={pc(st.a[i]?.[0])}>{fmtVol(st.a[i]?.[1])}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <dl className="stats">
            <dt>Tham chiếu</dt><dd className="c-ref">{fmtPrice(st.ref)}</dd>
            <dt>Trần / Sàn</dt><dd><span className="c-ceil">{fmtPrice(st.ceil)}</span> / <span className="c-floor">{fmtPrice(st.floor)}</span></dd>
            <dt>Mở cửa</dt><dd className={pc(st.open)}>{fmtPrice(st.open)}</dd>
            <dt>Cao / Thấp</dt><dd><span className={pc(st.high)}>{fmtPrice(st.high)}</span> / <span className={pc(st.low)}>{fmtPrice(st.low)}</span></dd>
            <dt>Tổng KL</dt><dd>{fmtVol(st.totVol)}</dd>
            <dt>Giá trị ước tính</dt><dd>{st.avg && st.totVol ? ((st.ex === 'PS' ? (st.avg * st.totVol * 100_000) / 1e9 : (st.avg * st.totVol) / 1e6)).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + ' tỷ' : ''}</dd>
            {st.ex === 'PS' && <><dt>OI (KL mở)</dt><dd>{fmtVol(st.oi)}</dd></>}
            <dt>NN mua / bán</dt><dd>{fmtVol(st.fB)} / {fmtVol(st.fS)}</dd>
            <dt>NN ròng</dt><dd className={st.fB - st.fS >= 0 ? 'c-up' : 'c-down'}>{fmtVol(st.fB - st.fS)}</dd>
          </dl>
        </div>
      )}
      {indOpen && <IndicatorDialog active={inds} osc={osc} builtins={builtins} cvdAvailable={fpS.enabled && fpAllowed}
        onToggle={(id) => setInds((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]))} onOsc={setOsc}
        onReset={resetIndicators} onClose={() => setIndOpen(false)} />}
      {search !== null && <SymbolSearch initial={search} onClose={() => setSearch(null)} onSelect={(x) => { setSearch(null); if (x !== sym) onPick(x); }} />}
    </div>
  );
}

/** Khung số liệu phái sinh (góc phải trên biểu đồ): tổng dư mua/bán realtime, chênh lệch, KL khớp, OI, basis */
function PsPanel({ st, vn30 }: { st: any; vn30?: number }) {
  const [hide, setHide] = useState(() => { try { return localStorage.getItem('psPanel') === '0'; } catch { return false; } });
  const toggle = () => { setHide(!hide); try { localStorage.setItem('psPanel', hide ? '1' : '0'); } catch { /* */ } };
  const flash = useRef<HTMLDivElement>(null);
  const prev = useRef<string>('');
  const key = `${st.totBid}|${st.totAsk}`;
  useEffect(() => {
    if (prev.current && prev.current !== key && flash.current) { flash.current.classList.remove('flash'); void flash.current.offsetWidth; flash.current.classList.add('flash'); }
    prev.current = key;
  }, [key]);
  if (hide) return <button className="ps-panel-min" onClick={toggle} title="Hiện bảng dư mua/bán">Dư M/B ▸</button>;
  const tb = st.totBid || 0, ta = st.totAsk || 0, sum = tb + ta;
  const pb = sum ? (tb / sum) * 100 : 50;
  const diff = tb - ta;
  const px = st.last || st.ref;
  const basis = vn30 ? px - vn30 : null;
  const n = (v?: number) => (v === undefined || v === null ? '—' : Math.round(v).toLocaleString('vi-VN'));
  return (
    <div className="ps-panel" onPointerDown={(e) => e.stopPropagation()}>
      <div className="ps-head"><b>{st.s}</b><span className="muted">{st.code}</span><button onClick={toggle} title="Thu gọn">–</button></div>
      <div className="ps-tot" ref={flash}>
        <div><span>Tổng dư mua</span><b className="c-up">{n(tb)}</b></div>
        <div><span>Tổng dư bán</span><b className="c-down">{n(ta)}</b></div>
      </div>
      <div className="ps-bar" title={`Mua ${pb.toFixed(0)}% · Bán ${(100 - pb).toFixed(0)}%`}><i style={{ width: `${pb}%` }} /></div>
      <div className="ps-row"><span>Chênh lệch</span><b className={diff >= 0 ? 'c-up' : 'c-down'}>{diff > 0 ? '+' : ''}{n(diff)}</b><small>{pb.toFixed(0)}% / {(100 - pb).toFixed(0)}%</small></div>
      <div className="ps-row"><span>KL khớp</span><b>{n(st.totVol)}</b>{st.lastVol ? <small>+{n(st.lastVol)}</small> : null}</div>
      <div className="ps-row"><span>OI</span><b>{n(st.oi)}</b>{basis !== null && <small className={basis >= 0 ? 'c-up' : 'c-down'}>Basis {basis > 0 ? '+' : ''}{basis.toFixed(1)}</small>}</div>
      <div className="ps-row"><span>NN mua/bán</span><b>{n(st.fB)} / {n(st.fS)}</b></div>
    </div>
  );
}

/** Thanh kéo giãn giữa 2 vùng (h: kéo lên/xuống, v: kéo trái/phải) */
function Splitter({ dir, onDrag, onReset, onEnd, title }: { dir: 'h' | 'v'; onDrag: (delta: number) => void; onReset: () => void; onEnd?: () => void; title?: string }) {
  const down = (e: React.PointerEvent) => {
    e.preventDefault();
    let last = dir === 'h' ? e.clientY : e.clientX;
    const move = (ev: PointerEvent) => { const p = dir === 'h' ? ev.clientY : ev.clientX; if (p !== last) { onDrag(p - last); last = p; } };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); document.body.classList.remove('resizing', 'resizing-' + dir); onEnd?.(); };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
    document.body.classList.add('resizing', 'resizing-' + dir);
  };
  return <div className={`splitter ${dir}`} onPointerDown={down} onDoubleClick={() => { onReset(); onEnd?.(); }} title={title} />;
}

/** Bọc OhlcLegend: tự render lại khi kho thay đổi (không kéo theo StockDetail) */
function LiveLegend({ store, get, bars, lines, ...rest }: { store: { get: () => number; sub: (f: () => void) => () => void }; get: () => number; bars: { current: Bar[] }; lines: { current: { label: string; color: string; values: (number | null)[] }[] }; res: string; sym: string; name: string; ex: string }) {
  useSyncExternalStore(store.sub, store.get);
  return <OhlcLegend idx={get()} bars={bars.current} lines={lines.current} {...rest} />;
}

/** Chú thích kiểu Fiant/TradingView: mã · khung · sàn · tên công ty, O/H/L/C, rồi giá trị các đường MA/chỉ báo tại nến dưới con trỏ */
function OhlcLegend({ idx, bars, lines, res, sym, name, ex }: { idx: number; bars: Bar[]; lines: { label: string; color: string; values: (number | null)[] }[]; res: string; sym: string; name: string; ex: string }) {
  const bar = bars[idx];
  if (!bar) return null;
  const up = bar.close >= bar.open, cls = up ? 'c-up' : 'c-down';
  const f = (v: number) => (Math.abs(v) >= 1000 ? v.toFixed(1) : v.toFixed(2));
  const prev = bars[idx - 1]?.close ?? bar.open;
  const chg = bar.close - prev, pc = prev ? (chg / prev) * 100 : 0;
  const d = new Date((bar.time + 7 * 3600) * 1000).toISOString();
  const when = res === '1M' ? `${d.slice(5, 7)}/${d.slice(0, 4)}` : isDW(res) ? d.slice(0, 10).split('-').reverse().join('/') : `${d.slice(8, 10)}/${d.slice(5, 7)} ${d.slice(11, 16)}`;
  const vol = bar.volume >= 1e6 ? (bar.volume / 1e6).toFixed(2) + 'tr' : bar.volume >= 1e3 ? (bar.volume / 1e3).toFixed(1) + 'k' : String(bar.volume);
  return (
    <div className="ohlc-legend">
      <div className="lg-row">
        <b className="lg-sym">{sym}</b><span className="lg-meta">· {RES_SHORT[res]}{ex ? ` · ${ex}` : ''}</span>
        {name && <span className="lg-name" title={name}>{name}</span>}
      </div>
      <div className="lg-row">
        <span className="muted">{when}</span>
        <span>O <b className={cls}>{f(bar.open)}</b></span><span>H <b className={cls}>{f(bar.high)}</b></span>
        <span>L <b className={cls}>{f(bar.low)}</b></span><span>C <b className={cls}>{f(bar.close)}</b></span>
        <b className={cls}>{chg >= 0 ? '+' : ''}{f(chg)} ({pc >= 0 ? '+' : ''}{pc.toFixed(2)}%)</b>
        <span>KL <b>{vol}</b></span>
      </div>
      {lines.length > 0 && (
        <div className="lg-row">
          {lines.map((l) => { const v = l.values[idx]; return <span key={l.label} style={{ color: l.color }}>{l.label} <b>{v === null || v === undefined ? '—' : f(v)}</b></span>; })}
        </div>
      )}
    </div>
  );
}
