import { useEffect, useMemo, useRef, useState } from 'react';
import { prefetchCandles, cancelPrefetch, getCandles, lastRes } from '../lib/candleCache';
import { api, type Metrics } from '../lib/api';
import { fmtBig } from '../lib/format';
import { loadSymbols, fold } from './SymbolSearch';

type Pred = (m: Metrics) => boolean;
// Nhóm bộ lọc (danh sách thả xuống)
const GROUPS: { id: string; label: string; keys: string[]; strip?: RegExp }[] = [
  { id: 'ma', label: '📈 Đường trung bình', keys: ['ma10up', 'above10', 'ma10down', 'ma20up', 'ma20down', 'above20', 'uptrend', 'golden'] },
  { id: 'week', label: '📅 Khung tuần', keys: ['w200', 'w200up'], strip: /^📅 Tuần: / },
  { id: 'osc', label: '📊 Động lượng & khối lượng', keys: ['rsi30', 'rsi70', 'macd', 'ema', 'emaUp', 'emaDown', 'vol2x', 'bbLow', 'hi52'] },
  { id: 'ew', label: '🌊 Sóng thần', keys: ['ewBuy', 'ewStrong', 'ewRecBuy', 'ewAccum'], strip: /^🌊 Sóng thần: / },
  { id: 'smc', label: '◆ SMC', keys: ['smcSupport', 'smcNearSup', 'smcDiscount', 'smcFvg', 'smcChochUp', 'smcBosUp', 'smcTrendUp'], strip: /^◆ SMC: / },
];
const PRESETS: { key: string; label: string; hint: string; test: Pred }[] = [
  { key: 'ma10up', label: '🟢 Vượt lên MA10', hint: 'Phiên trước đóng cửa ≤ MA10, giá hiện tại > MA10 (mới vượt trong phiên này)', test: (m) => m.ma10CrossUp },
  { key: 'above10', label: 'Trên MA10', hint: 'Tất cả mã có giá hiện tại > MA10 (trung bình 10 phiên)', test: (m) => m.aboveMa10 },
  { key: 'ma10down', label: '🔴 Thủng MA10', hint: 'Phiên trước ≥ MA10, giá hiện tại < MA10', test: (m) => m.ma10CrossDown },
  { key: 'ma20up', label: '🟢 Cắt lên MA20 (MUA)', hint: 'Phiên trước đóng cửa ≤ MA20, giá hiện tại > MA20', test: (m) => m.ma20CrossUp },
  { key: 'ma20down', label: '🔴 Cắt xuống MA20', hint: 'Phiên trước ≥ MA20, giá hiện tại < MA20', test: (m) => m.ma20CrossDown },
  { key: 'above20', label: 'Trên MA20', hint: 'Giá > MA20', test: (m) => m.aboveMa20 },
  { key: 'w200', label: '📅 Tuần: giá trên MA200', hint: 'Khung TUẦN: giá hiện tại > MA200 tuần (trung bình 200 tuần; cần mã niêm yết ≥ 200 tuần)', test: (m) => m.aboveWMa200 },
  { key: 'w200up', label: '📅 Tuần: cắt lên MA200', hint: 'Khung TUẦN: tuần trước đóng cửa ≤ MA200 tuần, tuần này giá > MA200 tuần', test: (m) => m.wMa200CrossUp },
  { key: 'uptrend', label: 'Xu hướng tăng', hint: 'Giá > MA20 > MA50 > MA200', test: (m) => !!(m.ma20 && m.ma50 && m.ma200 && m.price > m.ma20 && m.ma20 > m.ma50 && m.ma50 > m.ma200) },
  { key: 'rsi30', label: 'RSI quá bán (<30)', hint: 'RSI(14) < 30', test: (m) => m.rsi14 !== null && m.rsi14 < 30 },
  { key: 'rsi70', label: 'RSI quá mua (>70)', hint: 'RSI(14) > 70', test: (m) => m.rsi14 !== null && m.rsi14 > 70 },
  { key: 'vol2x', label: 'KL đột biến (≥2× TB20)', hint: 'KL hôm nay ≥ 2 lần TB 20 phiên', test: (m) => (m.volRatio || 0) >= 2 },
  { key: 'macd', label: 'MACD cắt lên', hint: 'Histogram MACD chuyển từ âm sang dương', test: (m) => m.macdCrossUp },
  { key: 'ema', label: 'EMA9 cắt lên EMA21', hint: 'EMA9 vượt EMA21 phiên này', test: (m) => m.ema9CrossUp },
  { key: 'emaUp', label: '🟢 EMA10 cắt lên EMA20 (BUY)', hint: 'Chiến lược EMA cross (che_trader): EMA10 vượt EMA20 phiên này', test: (m) => m.emaCrossUp },
  { key: 'emaDown', label: '🔴 EMA10 cắt xuống EMA20 (SELL)', hint: 'EMA10 xuống dưới EMA20 phiên này', test: (m) => m.emaCrossDown },
  { key: 'ewBuy', label: '🌊 Sóng thần: Tín hiệu MUA', hint: 'Sóng thần (Elliott Wave) khung NGÀY: tín hiệu EW = BUY — sóng điều chỉnh giảm (Zigzag/Flat/Tam giác/WXY) đã hoàn tất, kỳ vọng sóng tăng. Đã loại tín hiệu hết hiệu lực (giá đã thủng mức dừng lỗ của mẫu sóng)', test: (m) => ewBuyValid(m) },
  { key: 'ewStrong', label: '🌊 Sóng thần: MUA đồng thuận (tin cậy ≥ 70%)', hint: 'Tín hiệu MUA còn hiệu lực + khuyến nghị tổng hợp BUY/STRONG BUY + độ tin cậy mẫu sóng ≥ 70% (lọc chặt nhất)', test: (m) => ewBuyValid(m) && (m.ewRec === 'BUY' || m.ewRec === 'STRONG BUY') && m.ewConf >= 70 },
  { key: 'ewRecBuy', label: '🌊 Sóng thần: Khuyến nghị BUY / STRONG BUY', hint: 'Khuyến nghị tổng hợp của Sóng thần (sóng + EMA + RSI + MACD + Stoch + ADX + xu hướng Tuần/Ngày) ≥ BUY', test: (m) => m.ewRec === 'BUY' || m.ewRec === 'STRONG BUY' },
  { key: 'ewAccum', label: '🌊 Sóng thần: Tích luỹ (ACCUMULATE)', hint: 'Tín hiệu EW = ACCUMULATE — thị trường giảm, RSI/Stoch quá bán, MACD cải thiện: vùng gom dần cho nhà đầu tư dài hạn', test: (m) => m.ewSig === 'ACCUMULATE' },
  { key: 'smcSupport', label: '◆ SMC: Giá trong vùng hỗ trợ (OB tăng)', hint: 'Khung NGÀY: giá hiện tại nằm TRONG một Order Block tăng còn hiệu lực (vùng cầu, hộp xanh trên biểu đồ SMC — 5 OB nội bộ + 5 OB swing gần nhất)', test: (m) => m.smcInBullOB },
  { key: 'smcNearSup', label: '◆ SMC: Gần vùng hỗ trợ (≤ 3%)', hint: 'Khung NGÀY: giá trong OB tăng hoặc cách đỉnh OB tăng gần nhất tối đa 3% (sắp về vùng hỗ trợ)', test: (m) => m.smcNearBullOB },
  { key: 'smcDiscount', label: '◆ SMC: Vùng Discount', hint: 'Giá nằm nửa dưới biên swing hiện tại (dưới mức cân bằng 50%) — vùng "giá rẻ" theo SMC', test: (m) => m.smcDiscount },
  { key: 'smcFvg', label: '◆ SMC: Trong FVG tăng', hint: 'Giá đang lấp vào một Fair Value Gap tăng chưa bị lấp hết (hỗ trợ phụ)', test: (m) => m.smcInBullFVG },
  { key: 'smcChochUp', label: '◆ SMC: CHoCH tăng', hint: 'Smart Money Concepts (LuxAlgo): đổi cấu trúc sang tăng ở phiên này', test: (m) => m.smcBullChoch },
  { key: 'smcBosUp', label: '◆ SMC: BOS tăng', hint: 'Phá vỡ cấu trúc tăng (tiếp diễn) ở phiên này', test: (m) => m.smcBullBos },
  { key: 'smcTrendUp', label: '◆ SMC: xu hướng swing tăng', hint: 'Cấu trúc swing gần nhất là tăng', test: (m) => m.smcSwingTrend === 1 },
  { key: 'golden', label: 'Golden cross', hint: 'MA50 cắt lên MA200', test: (m) => m.goldenCross },
  { key: 'bbLow', label: 'Chạm dải Bollinger dưới', hint: 'Giá ≤ BB dưới', test: (m) => m.bbLow !== null && m.price <= m.bbLow },
  { key: 'hi52', label: 'Đỉnh 52 tuần', hint: 'Giá ≥ 99% đỉnh 52 tuần', test: (m) => !!m.hi52 && m.price >= m.hi52 * 0.99 },
];

/** Tín hiệu MUA của Sóng thần còn hiệu lực: mức dừng lỗ (đáy mẫu sóng − ATR) vẫn nằm dưới giá */
const ewBuyValid = (m: Metrics) => (m.ewSig === 'BUY' || m.ewSig === 'BUY (Long)') && m.ewStop !== null && m.ewStop < m.price;

type Col = { k: keyof Metrics; label: string; fmt?: (m: Metrics) => string; cls?: (m: Metrics) => string };
const pcCls = (v: number | null) => (v === null ? '' : v > 0 ? 'c-up' : v < 0 ? 'c-down' : 'c-ref');
const n2 = (v: number | null) => (v === null || v === undefined ? '—' : v.toFixed(2));
const COLS: Col[] = [
  { k: 's', label: 'Mã' }, { k: 'ex', label: 'Sàn' },
  { k: 'price', label: 'Giá', fmt: (m) => m.price.toFixed(2), cls: (m) => pcCls(m.chgPc) },
  { k: 'chgPc', label: '%', fmt: (m) => (m.chgPc > 0 ? '+' : '') + m.chgPc.toFixed(2), cls: (m) => pcCls(m.chgPc) },
  { k: 'ma10', label: 'MA10', fmt: (m) => n2(m.ma10) },
  { k: 'distMa10', label: '% vs MA10', fmt: (m) => n2(m.distMa10), cls: (m) => pcCls(m.distMa10) },
  { k: 'ma20', label: 'MA20', fmt: (m) => n2(m.ma20) },
  { k: 'distMa20', label: '% vs MA20', fmt: (m) => n2(m.distMa20), cls: (m) => pcCls(m.distMa20) },
  { k: 'ma50', label: 'MA50', fmt: (m) => n2(m.ma50) },
  { k: 'wMa200', label: 'MA200 tuần', fmt: (m) => n2(m.wMa200) },
  { k: 'distWMa200', label: '% vs MA200T', fmt: (m) => n2(m.distWMa200), cls: (m) => pcCls(m.distWMa200) },
  { k: 'ewSig', label: 'Sóng thần', fmt: (m) => (m.ewSig === 'WAIT' ? 'CHỜ MUA' : m.ewSig) || '—', cls: (m) => (m.ewSig?.includes('BUY') ? 'c-up' : m.ewSig === 'ACCUMULATE' ? 'c-ref' : '') },
  { k: 'ewRec', label: 'Khuyến nghị', fmt: (m) => m.ewRec || '—', cls: (m) => (m.ewRec?.includes('BUY') ? 'c-up' : m.ewRec === 'ACCUMULATE' ? 'c-ref' : m.ewRec?.includes('SELL') ? 'c-down' : '') },
  { k: 'ewConf', label: 'Mẫu sóng', fmt: (m) => (m.ewPat && m.ewPat !== 'No Pattern' && m.ewPat !== 'Scanning...' ? `${m.ewPat} ${Math.round(m.ewConf)}%` : '—') },
  { k: 'ewBuyHigh', label: 'Vùng mua EW', fmt: (m) => (m.ewBuyLow === null || m.ewBuyHigh === null ? '—' : `${m.ewBuyLow.toFixed(2)}–${m.ewBuyHigh.toFixed(2)}`) },
  { k: 'ewTarget', label: 'Mục tiêu EW', fmt: (m) => n2(m.ewTarget) },
  { k: 'ewStop', label: 'Dừng lỗ EW', fmt: (m) => n2(m.ewStop), cls: (m) => (m.ewStop !== null && m.ewStop >= m.price ? 'c-down' : '') },
  { k: 'smcSupHigh', label: 'Hỗ trợ SMC', fmt: (m) => (m.smcSupLow === null || m.smcSupHigh === null ? '—' : `${m.smcSupLow.toFixed(2)}–${m.smcSupHigh.toFixed(2)}`) },
  { k: 'smcSupDist', label: '% tới HT', fmt: (m) => (m.smcSupDist === null ? '—' : m.smcSupDist === 0 ? 'trong OB' : m.smcSupDist.toFixed(2)), cls: (m) => (m.smcSupDist === 0 ? 'c-up' : '') },
  { k: 'smcZonePct', label: 'Biên swing %', fmt: (m) => (m.smcZonePct === null ? '—' : m.smcZonePct.toFixed(0)), cls: (m) => (m.smcZonePct === null ? '' : m.smcZonePct < 50 ? 'c-up' : 'c-down') },
  { k: 'rsi14', label: 'RSI14', fmt: (m) => n2(m.rsi14), cls: (m) => (m.rsi14 === null ? '' : m.rsi14 < 30 ? 'c-floor' : m.rsi14 > 70 ? 'c-ceil' : '') },
  { k: 'macdHist', label: 'MACD hist', fmt: (m) => n2(m.macdHist), cls: (m) => pcCls(m.macdHist) },
  { k: 'totVol', label: 'KL', fmt: (m) => fmtBig(m.totVol) },
  { k: 'volRatio', label: 'KL/TB20', fmt: (m) => (m.volRatio === null ? '—' : m.volRatio.toFixed(2) + '×') },
  { k: 'value', label: 'GTGD (tỷ)', fmt: (m) => m.value.toFixed(1) },
];

interface Props { onPick: (s: string) => void; onQuickAlert: (s: string) => void; watch: Set<string> }

export function Screener({ onPick, onQuickAlert, watch }: Props) {
  const [data, setData] = useState<{ asOf: string; loading: boolean; progress: { done: number; total: number }; rows: Metrics[] } | null>(null);
  // Lựa chọn bộ lọc được ghi nhớ. Mặc định KHÔNG lọc thanh khoản (để không âm thầm loại mã nào).
  const saved = (() => { try { return JSON.parse(localStorage.getItem('scrOpts') || '{}'); } catch { return {}; } })();
  const [presets, setPresets] = useState<string[]>(saved.presets ?? ['ma20up']);
  const [ex, setEx] = useState<string>(saved.ex ?? 'ALL');
  const [minValue, setMinValue] = useState<number>(saved.minValue ?? 0);     // GTGD tối thiểu (tỷ)
  const [minAvgVol, setMinAvgVol] = useState<number>(saved.minAvgVol ?? 0);  // KL TB20 tối thiểu
  const [onlyWatch, setOnlyWatch] = useState<boolean>(saved.onlyWatch ?? false);
  useEffect(() => { try { localStorage.setItem('scrOpts', JSON.stringify({ presets, ex, minValue, minAvgVol, onlyWatch })); } catch { /* */ } }, [presets, ex, minValue, minAvgVol, onlyWatch]);
  // Tìm mã/tên công ty: khi có từ khoá thì tìm trong TOÀN BỘ mã (bỏ qua các bộ lọc) như ô tìm kiếm ở bảng giá
  const [q, setQ] = useState('');
  const [names, setNames] = useState<Map<string, string>>(new Map());
  useEffect(() => { loadSymbols().then((l) => setNames(new Map(l.map((x) => [x.s, fold(x.name)])))); }, []);
  const [sort, setSort] = useState<{ k: keyof Metrics; dir: 1 | -1 }>({ k: 'value', dir: -1 });
  const [err, setErr] = useState('');

  useEffect(() => {
    let dead = false;
    // chỉ tải các dòng thay đổi kể từ lần trước (tiết kiệm băng thông); tab ẩn thì tạm dừng
    let ver = 0; const rows = new Map<string, any>();
    const load = () => {
      if (document.hidden && ver) return;
      api(`/screener?v=${ver}`).then((d) => {
        if (dead) return;
        if (d.full) rows.clear();
        for (const r of d.rows) rows.set(r.s, r);
        ver = d.v;
        setData({ ...d, rows: [...rows.values()] }); setErr('');
      }).catch((e) => !dead && setErr(e.message));
    };
    load();
    const t = setInterval(load, 5000); // cập nhật 5s/lần
    return () => { dead = true; clearInterval(t); };
  }, []);

  const fq = fold(q.trim());
  const hiddenByLiq = useRef(0);
  // số mã thoả từng bộ lọc (tính trên toàn thị trường, theo sàn đang chọn) — hiện trên nút
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const p of PRESETS) c[p.key] = (data?.rows || []).filter((m) => (ex === 'ALL' || m.ex === ex) && p.test(m)).length;
    return c;
  }, [data, ex]);
  const rows = useMemo(() => {
    if (!data) return [];
    if (fq) {
      const hit = data.rows.filter((m) => m.s.includes(fq) || (names.get(m.s) || '').includes(fq));
      // mã khớp chính xác / bắt đầu bằng từ khoá lên đầu
      return hit.sort((a, b) => Number(b.s === fq) - Number(a.s === fq) || Number(b.s.startsWith(fq)) - Number(a.s.startsWith(fq)) || a.s.localeCompare(b.s));
    }
    const preds = PRESETS.filter((p) => presets.includes(p.key)).map((p) => p.test);
    const out = data.rows.filter((m) =>
      (ex === 'ALL' || m.ex === ex) && m.value >= minValue && m.avgVol20 >= minAvgVol
      && (!onlyWatch || watch.has(m.s)) && preds.every((p) => p(m)));
    hiddenByLiq.current = data.rows.filter((m) => (ex === 'ALL' || m.ex === ex) && (!onlyWatch || watch.has(m.s)) && preds.every((p) => p(m))).length - out.length;
    return out.sort((a, b) => {
      const x = a[sort.k] as any, y = b[sort.k] as any;
      if (x === y) return 0;
      if (x === null) return 1; if (y === null) return -1;
      return (x > y ? 1 : -1) * sort.dir;
    });
  }, [data, presets, ex, minValue, minAvgVol, onlyWatch, watch, sort, fq, names]);

  const toggle = (k: string) => setPresets((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]));

  return (
    <div className="page">
      <div className="filters">
        <GroupMenus presets={presets} counts={counts} toggle={toggle} />
        <div className="chips active-chips">
          <span className="muted">Đang lọc:</span>
          {presets.length ? PRESETS.filter((p) => presets.includes(p.key)).map((p) => (
            <button key={p.key} title={`${p.hint} — bấm để bỏ`} className="on" onClick={() => toggle(p.key)}>{p.label} <small className="chip-n">{counts[p.key] ?? ''}</small> ✕</button>
          )) : <span className="muted">chưa chọn bộ lọc nào (hiện tất cả mã) — chọn trong các nhóm ở trên</span>}
          {presets.length > 1 && <button className="link" onClick={() => presets.forEach((k) => toggle(k))}>Xoá tất cả</button>}
          {presets.length > 1 && <span className="muted note">(mã phải thoả TẤT CẢ điều kiện)</span>}
        </div>
        <div className="frow">
          <label>Sàn <select value={ex} onChange={(e) => setEx(e.target.value)}>{['ALL', 'HOSE', 'HNX', 'UPCOM'].map((x) => <option key={x}>{x}</option>)}</select></label>
          <label>GTGD hôm nay ≥ <input type="number" value={minValue} min={0} step={1} onChange={(e) => setMinValue(+e.target.value)} /> tỷ</label>
          <label>KL TB20 ≥ <input type="number" value={minAvgVol} min={0} step={50000} onChange={(e) => setMinAvgVol(+e.target.value)} /></label>
          <label><input type="checkbox" checked={onlyWatch} onChange={(e) => setOnlyWatch(e.target.checked)} /> Chỉ danh mục</label>
          <input className="scr-search" placeholder="🔍 Tìm mã / tên công ty (Enter để mở biểu đồ)" value={q} onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && rows[0]) onPick(rows[0].s); if (e.key === 'Escape') setQ(''); }} />
          {fq && <button className="link" onClick={() => setQ('')}>✕ Xoá tìm kiếm</button>}
          <span className="muted">
            {fq && <b className="c-ref">Đang tìm “{q.trim()}” trong toàn bộ mã (bỏ qua bộ lọc) · </b>}{data ? `${rows.length} / ${data.rows.length} mã · lịch sử đến ${data.asOf || '…'}` : 'Đang tải…'}
            {!fq && hiddenByLiq.current > 0 && <> · <b className="c-ref">{hiddenByLiq.current} mã khác thoả tín hiệu nhưng bị ẩn do điều kiện thanh khoản</b> <button className="link" onClick={() => { setMinValue(0); setMinAvgVol(0); }}>Hiện tất cả</button></>}
            {data?.loading && ` · đang tải lịch sử ${data.progress.done}/${data.progress.total}`}
            {err && <span className="c-down"> · {err}</span>}
          </span>
        </div>
        <div className="muted note">Tín hiệu tính theo nến ngày (bộ lọc 📅 tính theo nến tuần: MA200 tuần = 199 tuần đã đóng + giá hiện tại; mã niêm yết chưa đủ 200 tuần sẽ không có MA200 tuần); phiên hôm nay dùng giá khớp realtime (MA20 = 19 phiên trước + giá hiện tại). Trong phiên, tín hiệu có thể xuất hiện rồi mất nếu giá quay lại dưới MA20 — chỉ xác nhận khi đóng cửa.</div>
      </div>
      <div className="table-wrap">
        <table className="grid">
          <thead>
            <tr>
              {COLS.map((c) => (
                <th key={c.k} onClick={() => setSort((s) => ({ k: c.k, dir: s.k === c.k ? (-s.dir as 1 | -1) : -1 }))}>
                  {c.label}{sort.k === c.k ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''}
                </th>
              ))}
              <th>Tín hiệu</th><th />
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 2000).map((m) => (
              <tr key={m.s} onClick={() => onPick(m.s)} onMouseEnter={() => prefetchCandles(m.s)} onMouseLeave={cancelPrefetch} onPointerDown={() => { getCandles(m.s, lastRes()).catch(() => {}); }}>
                {COLS.map((c) => <td key={c.k} className={c.cls?.(m) || ''}>{c.fmt ? c.fmt(m) : String(m[c.k])}</td>)}
                <td className="tags">
                  {m.ma10CrossUp && <span className="tag buy">MA10↑</span>}
                  {m.ma20CrossUp && <span className="tag buy">MUA · MA20↑</span>}
                  {m.wMa200CrossUp && <span className="tag buy">MA200 tuần↑</span>}
                  {m.ma20CrossDown && <span className="tag sell">MA20↓</span>}
                  {m.macdCrossUp && <span className="tag">MACD↑</span>}
                  {m.ema9CrossUp && <span className="tag">EMA9↑</span>}
                  {m.emaCrossUp && <span className="tag buy">BUY · EMA10↑20</span>}
                  {m.emaCrossDown && <span className="tag sell">SELL · EMA10↓20</span>}
                  {ewBuyValid(m) && <span className="tag buy" title={`Sóng thần: ${m.ewPat} · ${m.ewRec}`}>🌊 BUY</span>}
                  {m.smcInBullOB && <span className="tag buy" title={`${m.smcSupKind}: ${m.smcSupLow}–${m.smcSupHigh}`}>HT SMC</span>}
                  {m.smcBullChoch && <span className="tag buy">CHoCH↑</span>}
                  {m.smcBearChoch && <span className="tag sell">CHoCH↓</span>}
                  {m.smcBullBos && <span className="tag">BOS↑</span>}
                  {m.goldenCross && <span className="tag">Golden</span>}
                </td>
                <td><button className="icon" title="Tạo cảnh báo" onClick={(e) => { e.stopPropagation(); onQuickAlert(m.s); }}>🔔</button></td>
              </tr>
            ))}
          </tbody>
        </table>

        {data && !rows.length && <div className="empty">Không có mã nào thỏa điều kiện.</div>}
      </div>
    </div>
  );
}

/** Các nút nhóm bộ lọc, bấm mở danh sách thả xuống để chọn (có số mã thoả mỗi điều kiện) */
function GroupMenus({ presets, counts, toggle }: { presets: string[]; counts: Record<string, number>; toggle: (k: string) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const f = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(null); };
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); setOpen(null); } };
    document.addEventListener('mousedown', f); document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', f); document.removeEventListener('keydown', k); };
  }, [open]);
  return (
    <div className="grp-menus" ref={root}>
      {GROUPS.map((g) => {
        const sel = g.keys.filter((k) => presets.includes(k)).length;
        return (
          <div key={g.id} className="grp">
            <button className={`grp-btn${sel ? ' on' : ''}${open === g.id ? ' open' : ''}`} onClick={() => setOpen(open === g.id ? null : g.id)}>
              {g.label}{sel ? <b className="grp-n">{sel}</b> : null} <span className="caret">▾</span></button>
            {open === g.id && (
              <div className="grp-pop">
                {g.keys.map((k) => PRESETS.find((p) => p.key === k)!).map((p) => (
                  <label key={p.key} className={presets.includes(p.key) ? 'on' : ''} title={p.hint}>
                    <input type="checkbox" checked={presets.includes(p.key)} onChange={() => toggle(p.key)} />
                    <span className="grp-l">{g.strip ? p.label.replace(g.strip, '') : p.label}<small>{p.hint}</small></span>
                    <span className="chip-n">{counts[p.key] ?? ''}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
