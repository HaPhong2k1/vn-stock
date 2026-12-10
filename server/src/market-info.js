import { exSession } from './market-hours.js';
import { vnDate } from './daily.js';
import { sma, rsi } from '../../shared/indicators.js';

/**
 * Thông tin thị trường: tổng hợp chỉ số, độ rộng, thanh khoản, khối ngoại, dòng tiền, nhóm ngành
 * và nhận định tự động (theo quy tắc) + kịch bản phiên sau khi đã hết phiên.
 * Không phải khuyến nghị đầu tư.
 */
const IDX_ORDER = ['10', '11', '02', '12', '03'];
const r1 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);
const r2 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);
const ty = (v) => v / 1e9; // đồng -> tỷ đồng
const fmtTy = (v) => `${Math.abs(ty(v)).toLocaleString('vi-VN', { maximumFractionDigits: v && Math.abs(ty(v)) < 10 ? 1 : 0 })} tỷ`;
const pcs = (x) => `${x > 0 ? '+' : ''}${x.toLocaleString('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
const pts = (x) => x.toLocaleString('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export class MarketInfo {
  constructor({ store, daily, getHistory, sectors, log = console }) {
    Object.assign(this, { store, daily, getHistory, sectors, log });
    this.cache = { at: 0, data: null };
    this.hist = { at: 0, bars: [] };
  }

  async vnHistory() {
    if (Date.now() - this.hist.at < 60_000 && this.hist.bars.length) return this.hist.bars;
    try {
      const to = Math.floor(Date.now() / 1000);
      const bars = await this.getHistory({ symbol: 'VNINDEX', resolution: '1D', from: to - 420 * 86400, to });
      if (bars.length) this.hist = { at: Date.now(), bars };
    } catch (e) { this.log.warn?.(`[market] VNINDEX history: ${e.message}`); }
    return this.hist.bars;
  }

  async get() {
    if (this.cache.data && Date.now() - this.cache.at < 10_000) return this.cache.data;
    const data = this.build(await this.vnHistory());
    this.cache = { at: Date.now(), data };
    return data;
  }

  build(histBars) {
    const today = vnDate();
    const rows = [];
    for (const st of this.store.stocks.values()) {
      if (!st || st.ex === 'PS' || !['HOSE', 'HNX', 'UPCOM'].includes(st.ex) || !/^[A-Z]{3}$/.test(st.s)) continue;
      const ref = +st.ref || 0, last = +st.last || 0, vol = +st.totVol || 0;
      if (!ref) continue;
      const px = last || ref, avgPx = +st.avg || px;
      const val = vol * avgPx * 1000;
      const fNet = (+st.fB || 0) - (+st.fS || 0);
      const b = this.daily.bars.get(st.s);
      const hv = b?.v?.slice(-20) || [];
      const avgVol20 = hv.length ? hv.reduce((a, x) => a + x, 0) / hv.length : 0;
      rows.push({
        s: st.s, ex: st.ex, ref, last: px, chg: last ? px - ref : 0, pct: last ? ((px - ref) / ref) * 100 : 0, vol, val,
        fB: +st.fB || 0, fS: +st.fS || 0, fNet, fNetVal: fNet * px * 1000, avgVol20, avgVal20: avgVol20 * px * 1000,
        volRatio: avgVol20 ? vol / avgVol20 : null, ceil: last && st.ceil && last >= st.ceil, floor: last && st.floor && last <= st.floor,
      });
    }
    const by = Object.fromEntries(rows.map((r) => [r.s, r]));

    // ----- chỉ số
    const indices = IDX_ORDER.map((c) => this.store.indices.get(c)).filter(Boolean).map((x) => ({
      code: x.code, name: x.name, value: x.value, chg: x.chg, chgPc: x.chgPc, val: x.val ? x.val * 1e6 : null, up: x.up, down: x.down, nochg: x.nochg,
    }));

    // ----- độ rộng & thanh khoản theo sàn
    const breadth = {};
    for (const ex of ['HOSE', 'HNX', 'UPCOM']) {
      const xs = rows.filter((r) => r.ex === ex && r.vol > 0);
      const val = xs.reduce((a, r) => a + r.val, 0), avg20 = xs.reduce((a, r) => a + r.avgVal20, 0);
      breadth[ex] = {
        up: xs.filter((r) => r.chg > 0).length, down: xs.filter((r) => r.chg < 0).length, flat: xs.filter((r) => r.chg === 0).length,
        ceil: xs.filter((r) => r.ceil).length, floor: xs.filter((r) => r.floor).length, val, avg20, valRatio: avg20 ? val / avg20 : null,
        fNetVal: xs.reduce((a, r) => a + r.fNetVal, 0), fBuyVal: xs.reduce((a, r) => a + r.fB * r.last * 1000, 0), fSellVal: xs.reduce((a, r) => a + r.fS * r.last * 1000, 0),
      };
    }
    const all = ['HOSE', 'HNX', 'UPCOM'].reduce((o, ex) => { for (const k in breadth[ex]) o[k] = (o[k] || 0) + (breadth[ex][k] || 0); return o; }, {});
    all.valRatio = all.avg20 ? all.val / all.avg20 : null;

    // ----- khối ngoại
    const pick = (r) => ({ s: r.s, ex: r.ex, last: r.last, pct: r2(r.pct), val: r.val, fNet: r.fNet, fNetVal: r.fNetVal, volRatio: r2(r.volRatio) });
    const fSorted = rows.filter((r) => r.fNet).sort((a, b) => b.fNetVal - a.fNetVal);
    const foreignBuy = fSorted.filter((r) => r.fNetVal > 0).slice(0, 10).map(pick);
    const foreignSell = fSorted.filter((r) => r.fNetVal < 0).reverse().slice(0, 10).map(pick);

    // ----- dòng tiền: giá trị giao dịch lớn nhất; cổ phiếu "đón dòng tiền" = tăng giá + KL vượt TB20 + thanh khoản đủ lớn
    const topValue = [...rows].sort((a, b) => b.val - a.val).slice(0, 10).map(pick);
    const inflow = rows.filter((r) => r.pct > 0 && r.volRatio && r.volRatio >= 1.3 && r.val >= 20e9)
      .sort((a, b) => b.val * b.volRatio - a.val * a.volRatio).slice(0, 10).map(pick);
    const outflow = rows.filter((r) => r.pct < 0 && r.volRatio && r.volRatio >= 1.3 && r.val >= 20e9)
      .sort((a, b) => b.val * b.volRatio - a.val * a.volRatio).slice(0, 10).map(pick);

    // ----- nhóm ngành: % thay đổi bình quân theo giá trị giao dịch, độ rộng, khối ngoại
    const sectors = this.sectors.map((g) => {
      const xs = g.syms.map((s) => by[s]).filter((r) => r && r.vol > 0);
      if (xs.length < 2) return null;
      const val = xs.reduce((a, r) => a + r.val, 0);
      const pct = val ? xs.reduce((a, r) => a + r.pct * r.val, 0) / val : 0;
      const avg20 = xs.reduce((a, r) => a + r.avgVal20, 0);
      const lead = [...xs].sort((a, b) => b.val - a.val).slice(0, 4).map((r) => ({ s: r.s, pct: r2(r.pct) }));
      return { id: g.id, name: g.name, pct: r2(pct), val, valRatio: avg20 ? r2(val / avg20) : null, up: xs.filter((r) => r.chg > 0).length,
        down: xs.filter((r) => r.chg < 0).length, n: xs.length, fNetVal: xs.reduce((a, r) => a + r.fNetVal, 0), lead };
    }).filter(Boolean).sort((a, b) => b.pct - a.pct);

    // ----- kỹ thuật VN-Index
    const vn = this.store.indices.get('10');
    const tech = this.vnTech(histBars, vn, today);
    const sess = exSession('HOSE');
    const closed = sess === 'CLOSED';
    const commentary = this.commentary({ vn, tech, all, breadth, foreignBuy, foreignSell, sectors, inflow, closed, sess });

    return { at: Date.now(), day: today, session: sess, closed, indices, breadth, all, foreignBuy, foreignSell, topValue, inflow, outflow, sectors, tech, commentary };
  }

  /** MA, RSI, hỗ trợ/kháng cự (pivot cổ điển của phiên gần nhất + MA + đỉnh/đáy 20 phiên) */
  vnTech(bars, vn, today) {
    if (!bars?.length) return null;
    const b = bars.map((x) => ({ ...x, day: vnDate(x.time * 1000) }));
    const last = b[b.length - 1];
    const live = +vn?.value || 0;
    if (live) {
      if (last.day === today) { last.close = live; last.high = Math.max(last.high, live); last.low = Math.min(last.low, live); }
      else if (exSession('HOSE') !== 'PRE_OPEN' && ![0, 6].includes(new Date(Date.now() + 7 * 3600e3).getUTCDay()))
        b.push({ time: Math.floor(Date.now() / 1000), day: today, open: live, high: live, low: live, close: live, volume: 0 });
    }
    const c = b.map((x) => x.close), n = c.length - 1;
    const m20 = sma(c, 20), ma20 = m20[n], ma50 = sma(c, 50)[n], ma200 = sma(c, 200)[n], rs = rsi(c, 14)[n];
    const ma20p = m20[n - 5];
    const L = b[n], prev = b[n - 1];
    const P = (L.high + L.low + L.close) / 3;
    const piv = { P, R1: 2 * P - L.low, S1: 2 * P - L.high, R2: P + (L.high - L.low), S2: P - (L.high - L.low) };
    const w20 = b.slice(-21, -1);
    const hi20 = Math.max(...w20.map((x) => x.high)), lo20 = Math.min(...w20.map((x) => x.low));
    const px = L.close;
    const lv = [
      ['MA20', ma20], ['MA50', ma50], ['MA200', ma200], ['Đỉnh 20 phiên', hi20], ['Đáy 20 phiên', lo20], ['Pivot R1', piv.R1], ['Pivot S1', piv.S1], ['Pivot R2', piv.R2], ['Pivot S2', piv.S2],
    ].filter(([, v]) => Number.isFinite(v));
    // 2 mức gần nhất mỗi phía, các mức cách nhau tối thiểu ~0,6% để có ý nghĩa
    const spread = (xs) => xs.reduce((o, x) => { if (!o.length || Math.abs(x[1] - o[o.length - 1][1]) >= px * 0.006) o.push(x); return o; }, []).slice(0, 2);
    const sup = spread(lv.filter(([, v]) => v < px * 0.998).sort((a, z) => z[1] - a[1]));
    const res = spread(lv.filter(([, v]) => v > px * 1.002).sort((a, z) => a[1] - z[1]));
    const vols = b.slice(-21, -1).map((x) => x.volume).filter(Boolean);
    return {
      close: r2(px), prevClose: r2(prev?.close), high: r2(L.high), low: r2(L.low), ma20: r2(ma20), ma50: r2(ma50), ma200: r2(ma200), rsi: r1(rs),
      ma20Slope: ma20 && ma20p ? r2(((ma20 - ma20p) / ma20p) * 100) : null, hi20: r2(hi20), lo20: r2(lo20),
      pivot: Object.fromEntries(Object.entries(piv).map(([k, v]) => [k, r2(v)])),
      support: sup.map(([k, v]) => ({ k, v: r2(v) })), resistance: res.map(([k, v]) => ({ k, v: r2(v) })),
      avgVol20: vols.length ? vols.reduce((a, x) => a + x, 0) / vols.length : null, vol: L.volume || null,
      spark: b.slice(-90).map((x, i, arr) => ({ t: x.time, c: r2(x.close), ma20: r2(m20[n - arr.length + 1 + i]) })),
    };
  }

  /** Nhận định tự động theo quy tắc + kịch bản phiên sau */
  commentary({ vn, tech, all, breadth, foreignBuy, foreignSell, sectors, inflow, closed, sess }) {
    if (!vn?.value) return null;
    const chg = +vn.chg || 0, pc = +vn.chgPc || 0;
    const lines = [];
    const flat = Math.abs(pc) < 0.1;
    const dir = flat ? 'gần như đi ngang' : `${chg > 0 ? 'tăng' : 'giảm'} ${Math.abs(pc) >= 1.5 ? 'mạnh ' : Math.abs(pc) < 0.3 ? 'nhẹ ' : ''}`;
    lines.push(`VN-Index ${closed ? 'đóng cửa' : 'hiện'} ${dir}${flat ? ` (${chg >= 0 ? '+' : '−'}${pts(Math.abs(chg))} điểm) tại` : `${pts(Math.abs(chg))} điểm (${pcs(pc)}) ${chg > 0 ? 'lên' : 'xuống'}`} ${pts(+vn.value)} điểm.`);

    const up = all.up || 0, dn = all.down || 0;
    const br = up + dn ? up / (up + dn) : 0.5;
    lines.push(`Độ rộng ${br >= 0.6 ? 'tích cực' : br <= 0.4 ? 'tiêu cực' : 'cân bằng'} với ${up} mã tăng (${all.ceil || 0} trần), ${dn} mã giảm (${all.floor || 0} sàn) trên 3 sàn.`
      + (chg > 0 && br < 0.45 ? ' Chỉ số tăng nhưng số mã giảm chiếm ưu thế — sắc xanh chưa lan toả, chủ yếu nhờ nhóm trụ.' : '')
      + (chg < 0 && br > 0.55 ? ' Chỉ số giảm nhưng phần đông cổ phiếu vẫn tăng — áp lực chủ yếu đến từ nhóm vốn hoá lớn.' : ''));

    if (all.val) {
      const vr = all.valRatio;
      lines.push(`Giá trị khớp lệnh 3 sàn ${closed ? 'đạt' : 'tạm tính'} ${fmtTy(all.val)}${vr ? `, ${closed ? '' : 'bằng '}${Math.round(vr * 100)}% trung bình 20 phiên${closed ? (vr >= 1.2 ? ' — thanh khoản cải thiện rõ' : vr <= 0.8 ? ' — thanh khoản thấp, dòng tiền thận trọng' : '') : ''}` : ''}.`);
    }
    const fnet = all.fNetVal || 0;
    if (Math.abs(fnet) > 1e9) {
      lines.push(`Khối ngoại ${fnet > 0 ? 'mua ròng' : 'bán ròng'} ${fmtTy(fnet)}`
        + `${foreignBuy.length ? `, mua ròng nhiều nhất ${foreignBuy.slice(0, 3).map((r) => r.s).join(', ')}` : ''}`
        + `${foreignSell.length ? `; bán ròng mạnh ${foreignSell.slice(0, 3).map((r) => r.s).join(', ')}` : ''}.`);
    }
    if (sectors.length >= 4) {
      const top = sectors.slice(0, 3).filter((s) => s.pct > 0), bot = sectors.slice(-2).filter((s) => s.pct < 0).reverse();
      if (top.length) lines.push(`Nhóm ngành dẫn dắt: ${top.map((s) => `${s.name.replace(/^\S+\s/, '')} (${pcs(s.pct)})`).join(', ')}.`
        + (bot.length ? ` Yếu nhất: ${bot.map((s) => `${s.name.replace(/^\S+\s/, '')} (${pcs(s.pct)})`).join(', ')}.` : ''));
    }
    if (inflow.length) lines.push(`Cổ phiếu hút dòng tiền (tăng giá, khối lượng vượt trung bình 20 phiên): ${inflow.slice(0, 5).map((r) => r.s).join(', ')}.`);

    // ----- đánh giá xu hướng
    let score = 0; const why = [];
    if (tech) {
      const px = tech.close;
      if (tech.ma20) { if (px > tech.ma20) { score++; why.push('trên MA20'); } else { score--; why.push('dưới MA20'); } }
      if (tech.ma50) { if (px > tech.ma50) { score++; why.push('trên MA50'); } else { score--; why.push('dưới MA50'); } }
      if (tech.ma20 && tech.ma50) score += tech.ma20 > tech.ma50 ? 0.5 : -0.5;
      if (tech.ma20Slope != null) score += tech.ma20Slope > 0.3 ? 0.5 : tech.ma20Slope < -0.3 ? -0.5 : 0;
      if (tech.rsi != null) { if (tech.rsi >= 70) why.push(`RSI ${String(tech.rsi).replace('.', ',')} vùng quá mua`); else if (tech.rsi <= 30) why.push(`RSI ${String(tech.rsi).replace('.', ',')} vùng quá bán`); else why.push(`RSI ${String(tech.rsi).replace('.', ',')}`); }
      lines.push(`Kỹ thuật: VN-Index ${why.join(', ')}${tech.ma20 ? ` (MA20 ${pts(tech.ma20)}, MA50 ${tech.ma50 ? pts(tech.ma50) : '—'})` : ''}.`);
    }
    score += br >= 0.6 ? 1 : br <= 0.4 ? -1 : 0;
    score += fnet > 100e9 ? 0.5 : fnet < -100e9 ? -0.5 : 0;
    if (all.valRatio && closed) score += chg > 0 && all.valRatio >= 1.1 ? 0.5 : chg < 0 && all.valRatio >= 1.1 ? -0.5 : 0;
    score += pc >= 1 ? 0.5 : pc <= -1 ? -0.5 : 0;
    const bias = score >= 2.5 ? 'TÍCH CỰC' : score >= 1 ? 'KHẢ QUAN' : score > -1 ? 'TRUNG TÍNH' : score > -2.5 ? 'THẬN TRỌNG' : 'TIÊU CỰC';

    let scenario = null;
    if (closed && tech) {
      const S = tech.support, R = tech.resistance;
      const s1 = S[0], s2 = S[1] || S[0], r1v = R[0], r2v = R[1] || R[0];
      const f = (x) => (x ? `${pts(x.v)} (${x.k})` : '—');
      const up = score >= 1, down = score <= -1;
      const main = up
        ? `Xu hướng ngắn hạn đang được ủng hộ. VN-Index nhiều khả năng tiếp tục hướng lên kiểm định vùng kháng cự ${f(r1v)}; nếu vượt với thanh khoản trên trung bình, mục tiêu kế tiếp ${f(r2v)}.`
        : down
          ? `Áp lực điều chỉnh vẫn chiếm ưu thế. VN-Index có thể lùi về kiểm định vùng hỗ trợ ${f(s1)}; nếu thủng vùng này, mức hỗ trợ tiếp theo ${f(s2)}.`
          : `Thị trường nhiều khả năng giằng co, tích luỹ trong biên ${s1 ? pts(s1.v) : '—'} – ${r1v ? pts(r1v.v) : '—'} điểm, chờ tín hiệu rõ hơn từ thanh khoản và khối ngoại.`;
      const alt = up
        ? `Nếu gặp áp lực bán tại kháng cự và để mất ${f(s1)}, chỉ số có thể rung lắc về ${f(s2)}.`
        : down
          ? `Nếu giữ được ${f(s1)} và hồi phục vượt ${f(r1v)} với thanh khoản cải thiện, nhịp điều chỉnh có thể kết thúc sớm.`
          : `Bứt phá khỏi ${f(r1v)} sẽ mở ra xu hướng tăng; ngược lại thủng ${f(s1)} sẽ kích hoạt nhịp điều chỉnh.`;
      const stance = up
        ? `Có thể nắm giữ danh mục, ưu tiên cổ phiếu thuộc nhóm ngành dẫn dắt${sectors[0] ? ` (${sectors.slice(0, 2).map((s) => s.name.replace(/^\S+\s/, '')).join(', ')})` : ''}; hạn chế mua đuổi khi giá đã tăng nóng, có thể giải ngân thêm tại vùng hỗ trợ.`
        : down
          ? 'Hạn chế mở mới vị thế, ưu tiên quản trị rủi ro và hạ tỷ trọng cổ phiếu yếu khi hồi phục; chỉ cân nhắc giải ngân thăm dò tại vùng hỗ trợ mạnh.'
          : 'Giữ tỷ trọng cân bằng, giao dịch ngắn hạn trong biên độ; chỉ gia tăng tỷ trọng khi chỉ số xác nhận vượt kháng cự.';
      const ps = up ? 'Phái sinh: ưu tiên canh LONG khi VN30F điều chỉnh về hỗ trợ.' : down ? 'Phái sinh: ưu tiên canh SHORT khi VN30F hồi lên kháng cự.' : 'Phái sinh: giao dịch hai chiều trong biên, quản trị điểm cắt lỗ chặt.';
      scenario = { main, alt, stance, ps, support: S, resistance: R, pivot: tech.pivot };
    }
    return {
      title: closed ? 'Nhận định cuối phiên' : `Diễn biến trong phiên (${{ PRE_OPEN: 'trước giờ mở cửa', ATO: 'phiên ATO', CONT: 'đang giao dịch', BREAK: 'nghỉ trưa', ATC: 'phiên ATC' }[sess] || ''})`,
      lines, bias, score: r1(score), scenario,
      note: 'Nhận định được hệ thống tạo tự động từ dữ liệu giá, thanh khoản, khối ngoại và chỉ báo kỹ thuật — chỉ mang tính tham khảo, không phải khuyến nghị đầu tư.',
    };
  }
}
