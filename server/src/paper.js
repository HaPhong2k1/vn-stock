import crypto from 'node:crypto';
import { exSession, atoEnd, atcEnd, vnMinute } from './market-hours.js';
import { getHistory } from './history.js';
import { vnDate } from './daily.js';

/**
 * GIAO DỊCH GIẢ LẬP (paper trading) — không dùng tiền thật, khớp theo giá thị trường realtime.
 *
 * Cổ phiếu cơ sở (đơn vị giá: nghìn đồng, như bảng giá):
 *  - Lô 100 cổ phiếu, giá trong biên Sàn–Trần, bước giá HOSE 10/50/100đ, HNX/UPCOM 100đ.
 *  - Phí mua 0,15%; phí bán 0,15% + thuế TNCN 0,1% giá trị bán.
 *  - T+2: cổ phiếu mua về được bán sau 2 ngày làm việc. Tiền bán được dùng mua tiếp ngay (như ứng trước).
 * Phái sinh VN30F (giá: điểm; 1 điểm = 100.000đ / hợp đồng):
 *  - Mở vị thế Long/Short, ký quỹ ban đầu 17% giá trị hợp đồng, lãi/lỗ vị thế tính theo giá thị trường.
 *  - Phí 20.000đ/HĐ/chiều + thuế 0,1% × giá trị HĐ × tỷ lệ ký quỹ / 2.
 * Khớp lệnh:
 *  - LO mua: khớp ngay nếu giá bán tốt nhất ≤ giá đặt (khớp tại giá bán tốt nhất); nếu chưa thì chờ, khớp khi giá thị trường
 *    giao dịch ≤ giá đặt (khớp tại giá đặt). LO bán ngược lại.
 *  - MP (thị trường): khớp ngay tại giá bán/mua tốt nhất (hoặc giá khớp gần nhất). Chỉ trong giờ giao dịch.
 *  - Chỉ khớp trong phiên (ATO, liên tục, ATC). Lệnh chưa khớp hết hạn cuối ngày.
 */
export const RULES = {
  feeBuy: 0.0015, feeSell: 0.0015, taxSell: 0.001,
  psMult: 100_000, psIM: 0.17, psFee: 20_000, psTax: 0.001,
  defaultCapital: 1_000_000_000,
};
const MAX_TRADES = 1000, MAX_LEDGER = 2000, MAX_ORDERS = 500;
const err = (status, message) => Object.assign(new Error(message), { status });
const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
const round = (v, d = 0) => Math.round(v * 10 ** d) / 10 ** d;

export function tickOf(ex, price) {
  if (ex === 'PS') return 0.1;
  if (ex === 'HOSE') return price < 10 ? 0.01 : price < 50 ? 0.05 : 0.1;
  return 0.1;
}
const onTick = (p, t) => Math.abs(p / t - Math.round(p / t)) < 1e-6;

/** Ngày làm việc thứ n sau ngày d (bỏ T7, CN; chưa tính ngày lễ) */
export function addTradingDays(day, n) {
  const d = new Date(day + 'T00:00:00Z');
  while (n > 0) { d.setUTCDate(d.getUTCDate() + 1); if (![0, 6].includes(d.getUTCDay())) n--; }
  return d.toISOString().slice(0, 10);
}
const HAS_ATO = (ex) => ex === 'HOSE' || ex === 'PS';
const HAS_ATC = (ex) => ex === 'HOSE' || ex === 'HNX' || ex === 'PS';
/**
 * Giá khớp phiên ATO / ATC thật của ngày hôm nay, lấy từ nến 1 phút của sàn:
 *  ATO = giá mở của nến lúc kết thúc ATO (phái sinh 9:00, HOSE 9:15); ATC = giá đóng của nến 14:45.
 * KHÔNG dùng trường "giá mở cửa" của bảng giá vì trước/đầu phiên nó còn là giá của phiên hôm trước.
 * Trả về null nếu chưa có / không có khớp lệnh trong phiên đó.
 */
async function auctionPxFromBars(sym, ex, kind) {
  const m = kind === 'ATO' ? atoEnd(ex) : atcEnd(ex);
  if (m == null) return null;
  const to = Math.floor(Date.now() / 1000), today = vnDate();
  const bars = await getHistory({ symbol: sym, resolution: '1', from: to - 16 * 3600, to });
  const b = bars.find((x) => vnDate(x.time * 1000) === today && vnMinute(new Date(x.time * 1000)) === m && x.volume > 0);
  return b ? num(kind === 'ATO' ? b.open : b.close) || null : null;
}
const EX_VN = (ex) => (ex === 'PS' ? 'phái sinh' : ex);
const SESS_VN = { PRE_OPEN: 'trước giờ mở cửa', ATO: 'phiên ATO', CONT: 'khớp lệnh liên tục', BREAK: 'nghỉ trưa', ATC: 'phiên ATC', CLOSED: 'ngoài giờ giao dịch' };

/**
 * Loại lệnh theo sàn (quy định hiện hành):
 *  HOSE: LO, ATO, ATC, MP · HNX: LO, ATC, MOK, MAK, MTL · UPCOM: LO · Phái sinh: LO, ATO, ATC, MOK, MAK, MTL
 * + Lệnh điều kiện (công ty chứng khoán): STOP (lệnh dừng), TPSL (chốt lời/cắt lỗ OCO), TRAIL (trailing stop); GTD (hiệu lực nhiều ngày).
 */
export const ORDER_TYPES = {
  HOSE: ['LO', 'ATO', 'ATC', 'MP'], HNX: ['LO', 'ATC', 'MOK', 'MAK', 'MTL'], UPCOM: ['LO'], PS: ['LO', 'ATO', 'ATC', 'MOK', 'MAK', 'MTL'],
};
export const COND_KINDS = ['STOP', 'TPSL', 'TRAIL'];
const MARKET_TYPES = ['MP', 'MOK', 'MAK', 'MTL'];
const TYPE_VN = { LO: 'Lệnh giới hạn', ATO: 'Lệnh mở cửa', ATC: 'Lệnh đóng cửa', MP: 'Lệnh thị trường', MOK: 'Khớp toàn bộ hoặc huỷ', MAK: 'Khớp và huỷ phần còn lại', MTL: 'Thị trường chuyển giới hạn' };

export class PaperTrading {
  /** exSess(ex) -> PRE_OPEN | ATO | CONT | BREAK | ATC | CLOSED (phiên hiện tại của từng sàn; test có thể thay thế) */
  constructor(store, storage, log = console, { exSess = (ex) => exSession(ex), auctionPx = auctionPxFromBars, minute = () => vnMinute() } = {}) {
    this.store = store; this.storage = storage; this.log = log; this.exSess = exSess; this.auctionPx = auctionPx; this.minute = minute;
    this.apx = new Map(); // `${ngày}|${mã}|ATO/ATC` -> { px, at, pending }
    this.feedPx = new Map(); // `${ngày}|${mã}|ATO/ATC` -> giá khớp phiên suy ra từ bảng giá realtime (dự phòng)
    this.marks = new Map();  // `${ngày}|${mã}` -> { ato:{open,vol}, atc:{vol} } trạng thái bảng giá trong phiên ATO/ATC
    this.accounts = new Map();   // username -> account
    this.bySym = new Map();      // sym -> Set(username) có lệnh chờ
    this.dirty = new Set();
    this.listeners = new Set();
    store.on('stock', (st) => { if (this.bySym.has(st.s)) this.matchSym(st.s); });
    setInterval(() => this.flush(), 2000).unref();
    setInterval(() => this.dayRoll(), 60_000).unref();
    setInterval(() => this.auctionCheck(), 15_000).unref(); // khớp lệnh ATO / ATC
  }
  onEvent(fn) { this.listeners.add(fn); }
  emit(username, ev) { for (const f of this.listeners) f(username, ev); }

  async init() {
    for (const a of await this.storage.paperLoadAll()) {
      this.accounts.set(a.username, a);
      for (const o of a.orders) if (o.status === 'PENDING' || o.status === 'WAITING') this.watch(o.sym, a.username);
    }
    this.dayRoll();
    this.log.info(`[paper] ${this.accounts.size} tài khoản giao dịch`);
  }
  watch(sym, u) { if (!this.bySym.has(sym)) this.bySym.set(sym, new Set()); this.bySym.get(sym).add(u); }
  async flush() {
    for (const u of [...this.dirty]) { this.dirty.delete(u); const a = this.accounts.get(u); if (a) await this.storage.paperSave(a).catch((e) => this.log.warn('[paper] lưu lỗi', e.message)); }
  }
  touch(a) { a.updatedAt = Date.now(); this.dirty.add(a.username); }

  newAccount(username, capital = RULES.defaultCapital) {
    const a = { username, capital, cash: 0, createdAt: Date.now(), updatedAt: Date.now(), day: vnDate(),
      stocks: {}, ps: {}, orders: [], trades: [], ledger: [], nav: [], realized: 0, fees: 0 };
    this.ledger(a, 'DEPOSIT', capital, `Nạp vốn ${capital.toLocaleString('vi-VN')}đ`);
    return a;
  }
  get(username) {
    let a = this.accounts.get(username);
    if (!a) { a = this.newAccount(username); this.accounts.set(username, a); this.touch(a); }
    return a;
  }
  async reset(username, capital) {
    capital = [100e6, 500e6, 1e9, 2e9, 5e9, 10e9].includes(Number(capital)) ? Number(capital) : RULES.defaultCapital;
    const old = this.accounts.get(username);
    if (old) for (const o of old.orders) if (o.status === 'PENDING') o.status = 'CANCELLED';
    const a = this.newAccount(username, capital);
    if (old) a.resets = (old.resets || 0) + 1;
    this.accounts.set(username, a); this.touch(a);
    return this.view(username);
  }

  /** Người dùng xin cấp lại vốn (làm lại tài khoản) => chờ quản trị viên duyệt */
  requestReset(username, capital, note = '') {
    const a = this.get(username);
    capital = [100e6, 500e6, 1e9, 2e9, 5e9, 10e9].includes(Number(capital)) ? Number(capital) : RULES.defaultCapital;
    if (a.resetReq?.status === 'PENDING') throw err(400, 'Bạn đã có một yêu cầu đang chờ duyệt');
    a.resetReq = { capital, note: String(note || '').slice(0, 200), at: Date.now(), status: 'PENDING', nav: Math.round(this.nav(a)) };
    this.touch(a);
    return this.view(username);
  }
  cancelResetRequest(username) {
    const a = this.get(username);
    if (a.resetReq?.status === 'PENDING') { a.resetReq.status = 'CANCELLED'; this.touch(a); }
    return this.view(username);
  }
  resetRequests() {
    return [...this.accounts.values()].filter((a) => a.resetReq).map((a) => ({ user: a.username, ...a.resetReq, curNav: Math.round(this.nav(a)), capitalNow: a.capital, trades: a.trades.length }))
      .sort((x, y) => Number(y.status === 'PENDING') - Number(x.status === 'PENDING') || y.at - x.at).slice(0, 200);
  }
  async resolveReset(username, approve, by) {
    const a = this.accounts.get(username);
    if (!a?.resetReq || a.resetReq.status !== 'PENDING') throw err(404, 'Không có yêu cầu đang chờ');
    const req = { ...a.resetReq, status: approve ? 'APPROVED' : 'REJECTED', by, doneAt: Date.now() };
    if (approve) await this.reset(username, req.capital);
    const acc = this.accounts.get(username);
    acc.resetReq = req; this.touch(acc);
    this.emit(username, { type: 'reset', status: req.status });
    return req;
  }

  ledger(a, kind, amount, note, ref = '') {
    a.cash = round(a.cash + amount);
    a.ledger.unshift({ id: crypto.randomUUID(), at: Date.now(), kind, amount: round(amount), balance: a.cash, note, ref });
    if (a.ledger.length > MAX_LEDGER) a.ledger.length = MAX_LEDGER;
  }

  // ---------- tính toán
  stockAvail(pos, today = vnDate()) { return pos.lots.filter((l) => addTradingDays(l.day, 2) <= today).reduce((s, l) => s + l.qty, 0); }
  holds(a) {
    let cash = 0; const shares = {};
    for (const o of a.orders) {
      if (o.status !== 'PENDING') continue;
      const rem = o.qty - o.filled;
      if (o.market === 'stock') {
        if (o.side === 'B') cash += rem * o.price * 1000 * (1 + RULES.feeBuy);
        else shares[o.sym] = (shares[o.sym] || 0) + rem;
      } else cash += rem * (o.price * RULES.psMult * RULES.psIM + RULES.psFee); // giữ ký quỹ cho lệnh PS chờ (ước tính, kể cả lệnh đóng)
    }
    return { cash, shares };
  }
  psMargin(a) {
    let m = 0;
    for (const [sym, p] of Object.entries(a.ps)) { const px = num(this.store.stocks.get(sym)?.last) || p.avg; m += Math.abs(p.qty) * px * RULES.psMult * RULES.psIM; }
    return m;
  }
  psUnreal(a) {
    let u = 0;
    for (const [sym, p] of Object.entries(a.ps)) { const px = num(this.store.stocks.get(sym)?.last) || p.avg; u += (px - p.avg) * p.qty * RULES.psMult; }
    return u;
  }
  stockValue(a) {
    let v = 0;
    for (const [sym, p] of Object.entries(a.stocks)) { const st = this.store.stocks.get(sym); v += p.qty * (num(st?.last) || num(st?.ref) || p.avg) * 1000; }
    return v;
  }
  buyingPower(a) { return a.cash + Math.min(0, this.psUnreal(a)) - this.psMargin(a) - this.holds(a).cash; }

  // ---------- đặt / huỷ lệnh
  place(username, body, { parent = null } = {}) {
    const a = this.get(username);
    const market = body.market === 'ps' ? 'ps' : 'stock';
    const sym = String(body.sym || '').toUpperCase().trim();
    const side = body.side === 'S' ? 'S' : 'B';
    const qty = Math.floor(Number(body.qty));
    const st = this.store.stocks.get(sym);
    if (!st) throw err(400, `Không tìm thấy mã ${sym}`);
    const allowed = ORDER_TYPES[st.ex] || ['LO'];
    const type = String(body.type || 'LO').toUpperCase();
    // ----- Lệnh điều kiện: lưu ở trạng thái CHỜ KÍCH HOẠT, kiểm tra sức mua/cổ phiếu khi kích hoạt
    if (COND_KINDS.includes(type)) return this.placeCond(a, { ...body, market, sym, side, qty, kind: type }, st);
    if (!allowed.includes(type)) throw err(400, `Sàn ${st.ex === 'PS' ? 'phái sinh' : st.ex} không có lệnh ${type}. Các lệnh được phép: ${allowed.join(', ')}`);
    // ----- Thời gian đặt lệnh theo phiên của từng sàn
    const sess = this.exSess(st.ex);
    if (type === 'ATO' && !['PRE_OPEN', 'ATO', 'CLOSED'].includes(sess))
      throw err(400, `Lệnh ATO chỉ đặt trước hoặc trong phiên mở cửa (${st.ex === 'PS' ? 'phái sinh 8:45–9:00' : 'HOSE 9:00–9:15'}); hiện đang ${SESS_VN[sess]}`);
    if (type === 'ATC' && !['PRE_OPEN', 'ATO', 'CONT', 'BREAK', 'ATC', 'CLOSED'].includes(sess)) throw err(400, 'Lệnh ATC chỉ đặt được trước 14:45');
    if (MARKET_TYPES.includes(type) && sess !== 'CONT')
      throw err(400, `Lệnh ${type} (thị trường) chỉ đặt được trong phiên khớp lệnh liên tục của sàn ${EX_VN(st.ex)}; hiện đang ${SESS_VN[sess]}`);
    if ((market === 'ps') !== (st.ex === 'PS')) throw err(400, market === 'ps' ? `${sym} không phải hợp đồng phái sinh` : `${sym} là phái sinh — chọn tab Phái sinh`);
    if (!(qty > 0)) throw err(400, 'Khối lượng không hợp lệ');
    if (market === 'stock' && qty % 100) throw err(400, 'Khối lượng phải là bội số của 100 (lô chẵn)');
    if (market === 'stock' && qty > 500_000) throw err(400, 'Tối đa 500.000 cổ phiếu/lệnh');
    if (market === 'ps' && qty > 500) throw err(400, 'Tối đa 500 hợp đồng/lệnh');
    const ceil = num(st.ceil), floor = num(st.floor);
    // lệnh không ghi giá (ATO/ATC/thị trường): giữ tiền theo giá trần (mua) / sàn (bán) — như các công ty chứng khoán
    let price = type !== 'LO' ? (side === 'B' ? ceil : floor) || num(st.last) : round(Number(body.price), 2);
    if (!(price > 0)) throw err(400, 'Giá không hợp lệ');
    if (type === 'LO') {
      if (ceil && floor && (price > ceil + 1e-9 || price < floor - 1e-9)) throw err(400, `Giá phải trong khoảng Sàn ${floor} – Trần ${ceil}`);
      const t = tickOf(st.ex, price);
      if (!onTick(price, t)) throw err(400, `Bước giá của ${sym} là ${t}`);
    }
    // kiểm tra sức mua / cổ phiếu khả dụng
    const bp = this.buyingPower(a);
    if (market === 'stock') {
      if (side === 'B') {
        const need = qty * price * 1000 * (1 + RULES.feeBuy);
        if (need > bp + 1) throw err(400, `Không đủ sức mua: cần ${Math.round(need).toLocaleString('vi-VN')}đ, sức mua ${Math.round(bp).toLocaleString('vi-VN')}đ`);
      } else {
        const pos = a.stocks[sym];
        const avail = pos ? this.stockAvail(pos) - (this.holds(a).shares[sym] || 0) : 0;
        if (qty > avail) throw err(400, `Không đủ cổ phiếu khả dụng để bán (khả dụng ${avail.toLocaleString('vi-VN')}${pos && pos.qty > avail ? ', phần còn lại chờ về T+2' : ''})`);
      }
    } else {
      const pos = a.ps[sym]?.qty || 0, dir = side === 'B' ? 1 : -1;
      const opening = Math.max(0, qty - (Math.sign(pos) === -dir ? Math.abs(pos) : 0)); // phần mở mới (phần còn lại là đóng vị thế)
      const need = opening * price * RULES.psMult * RULES.psIM + qty * RULES.psFee;
      if (need > bp + 1) throw err(400, `Không đủ tiền ký quỹ: cần ${Math.round(need).toLocaleString('vi-VN')}đ, sức mua ${Math.round(bp).toLocaleString('vi-VN')}đ`);
    }
    const validUntil = this.validUntil(body, type);
    // Ngoài giờ (sau đóng cửa / cuối tuần): lệnh được ghi nhận cho phiên giao dịch kế tiếp
    const day = sess === 'CLOSED' ? addTradingDays(vnDate(), 1) : vnDate();
    const o = { id: crypto.randomUUID().slice(0, 8), at: Date.now(), day, market, sym, side, type, price, qty, filled: 0, avgFill: 0, status: 'PENDING', note: day !== vnDate() ? `Lệnh cho phiên ${day.split('-').reverse().join('/')}` : '', validUntil, parent };
    // lệnh vào sổ trước khi hết phiên mở cửa tham gia khớp ATO (sàn có ATO)
    if (HAS_ATO(st.ex) && ['PRE_OPEN', 'ATO', 'CLOSED'].includes(sess)) o.auct = 'ATO';
    a.orders.unshift(o);
    if (a.orders.length > MAX_ORDERS) a.orders.length = MAX_ORDERS;
    this.watch(sym, username);
    if (sess === 'CONT' && type !== 'ATO' && type !== 'ATC') this.tryMatch(a, o, st, true);
    this.touch(a);
    return o;
  }

  /** GTD: lệnh giới hạn / điều kiện có thể có hiệu lực tới ngày chỉ định (tối đa 30 ngày) */
  validUntil(body, type) {
    if (!body.validUntil || !['LO', ...COND_KINDS].includes(type)) return null;
    const v = String(body.validUntil).slice(0, 10), today = vnDate();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || v < today) throw err(400, 'Ngày hết hiệu lực không hợp lệ');
    if (v > addTradingDays(today, 30)) throw err(400, 'Lệnh GTD tối đa 30 ngày làm việc');
    return v;
  }

  /** Đặt lệnh điều kiện */
  placeCond(a, b, st) {
    const { market, sym, side, qty, kind } = b;
    if ((market === 'ps') !== (st.ex === 'PS')) throw err(400, `${sym} không đúng thị trường`);
    if (!(qty > 0) || (market === 'stock' && qty % 100)) throw err(400, 'Khối lượng không hợp lệ (cổ phiếu: bội số 100)');
    const last = num(st.last) || num(st.ref);
    const cond = { kind, sub: b.subType === 'MP' ? 'MARKET' : 'LO' };
    if (kind === 'STOP') {
      cond.trigger = round(Number(b.trigger), 2); cond.limit = b.subType === 'MP' ? null : round(Number(b.price) || cond.trigger, 2);
      if (!(cond.trigger > 0)) throw err(400, 'Nhập giá kích hoạt');
      if (side === 'B' && cond.trigger <= last) throw err(400, `Lệnh dừng MUA: giá kích hoạt phải cao hơn giá hiện tại ${last}`);
      if (side === 'S' && cond.trigger >= last) throw err(400, `Lệnh dừng BÁN: giá kích hoạt phải thấp hơn giá hiện tại ${last}`);
      if (cond.limit && (side === 'B' ? cond.limit < cond.trigger : cond.limit > cond.trigger)) throw err(400, `Lệnh dừng ${side === 'B' ? 'MUA: giá LO phải ≥' : 'BÁN: giá LO phải ≤'} giá kích hoạt ${cond.trigger} (nếu không sẽ khó khớp sau khi kích hoạt)`);
    } else if (kind === 'TPSL') {
      cond.tp = round(Number(b.tp), 2) || null; cond.sl = round(Number(b.sl), 2) || null;
      if (!cond.tp && !cond.sl) throw err(400, 'Nhập giá chốt lời và/hoặc giá cắt lỗ');
      // BÁN (đóng vị thế mua): chốt lời trên giá, cắt lỗ dưới giá; MUA (đóng vị thế bán khống PS): ngược lại
      const up = side === 'S';
      if (cond.tp && (up ? cond.tp <= last : cond.tp >= last)) throw err(400, `Giá chốt lời phải ${up ? 'cao' : 'thấp'} hơn giá hiện tại ${last}`);
      if (cond.sl && (up ? cond.sl >= last : cond.sl <= last)) throw err(400, `Giá cắt lỗ phải ${up ? 'thấp' : 'cao'} hơn giá hiện tại ${last}`);
      cond.sub = 'MARKET';
    } else if (kind === 'TRAIL') {
      cond.trail = Number(b.trail); cond.pct = !!b.trailPct;
      if (!(cond.trail > 0) || (cond.pct && cond.trail >= 50)) throw err(400, 'Khoảng trượt không hợp lệ');
      cond.peak = last; cond.sub = 'MARKET';
    }
    const o = { id: crypto.randomUUID().slice(0, 8), at: Date.now(), day: vnDate(), market, sym, side, type: kind, price: cond.limit || 0, qty, filled: 0, avgFill: 0,
      status: 'WAITING', note: '', cond, validUntil: this.validUntil(b, kind) };
    a.orders.unshift(o);
    if (a.orders.length > MAX_ORDERS) a.orders.length = MAX_ORDERS;
    this.watch(sym, a.username); this.touch(a);
    return o;
  }

  /** Kiểm tra lệnh điều kiện theo giá khớp mới nhất; kích hoạt => đặt lệnh con (LO / thị trường) */
  checkConds(a, st) {
    const last = num(st.last);
    if (!last) return;
    for (const o of a.orders.filter((x) => x.sym === st.s && x.status === 'WAITING')) {
      const c = o.cond, sell = o.side === 'S';
      let hit = false, why = '';
      if (c.kind === 'STOP') { hit = sell ? last <= c.trigger : last >= c.trigger; why = `giá ${last} chạm giá kích hoạt ${c.trigger}`; }
      else if (c.kind === 'TPSL') {
        if (c.tp && (sell ? last >= c.tp : last <= c.tp)) { hit = true; why = `chốt lời: giá ${last} chạm ${c.tp}`; }
        else if (c.sl && (sell ? last <= c.sl : last >= c.sl)) { hit = true; why = `cắt lỗ: giá ${last} chạm ${c.sl}`; }
      } else if (c.kind === 'TRAIL') {
        c.peak = sell ? Math.max(c.peak, last) : Math.min(c.peak, last);
        const gap = c.pct ? (c.peak * c.trail) / 100 : c.trail;
        if (sell ? last <= c.peak - gap : last >= c.peak + gap) { hit = true; why = `trailing: giá ${last} cách đỉnh/đáy ${c.peak} ≥ ${c.trail}${c.pct ? '%' : ''}`; }
      }
      if (!hit) continue;
      const ex = st.ex, mkt = (ORDER_TYPES[ex] || []).find((t) => ['MP', 'MTL', 'MAK'].includes(t));
      const sub = c.sub === 'MARKET' ? (mkt || 'LO') : 'LO';
      const price = sub === 'LO' ? (c.limit || (sell ? num(st.floor) : num(st.ceil)) || last) : undefined;
      try {
        const child = this.place(a.username, { market: o.market, sym: o.sym, side: o.side, type: sub, price, qty: o.qty }, { parent: o.id });
        o.status = 'TRIGGERED'; o.note = `Kích hoạt (${why}) → lệnh ${sub}${child.status === 'FILLED' ? ' đã khớp' : ''}`; o.child = child.id; o.triggeredAt = Date.now();
      } catch (e) { o.status = 'REJECTED'; o.note = `Kích hoạt (${why}) nhưng bị từ chối: ${e.message}`; }
      this.touch(a);
    }
  }

  /**
   * Khớp lệnh định kỳ (mô phỏng):
   *  - Hết phiên ATO (HOSE 9:15, phái sinh 9:00): lệnh ATO và lệnh LO vào sổ trước đó có giá phù hợp khớp tại giá mở cửa;
   *    lệnh ATO không khớp bị huỷ.
   *  - Hết phiên ATC (14:45, HOSE/HNX/phái sinh): lệnh ATC và lệnh LO còn chờ có giá phù hợp khớp tại giá đóng cửa;
   *    lệnh ATC không khớp bị huỷ. UPCOM không có ATC.
   *  - Trong phiên ATO/ATC không khớp liên tục.
   */
  /**
   * Dự phòng khi chưa lấy được nến 1 phút: theo dõi bảng giá realtime.
   *  ATC: trong phiên ATC ghi lại tổng KL; sau 14:45 tổng KL tăng => đã khớp ATC, giá khớp cuối = giá ATC.
   *  ATO: trong phiên ATO ghi lại giá mở cửa (có thể là giá cũ của hôm trước) + tổng KL; sau ATO, nếu giá mở cửa
   *       đổi khác và KL tăng => giá mở cửa mới là giá khớp ATO.
   */
  observe(st, sess, today) {
    const k = `${today}|${st.s}`, m = this.marks.get(k) || {};
    const vol = num(st.totVol), open = num(st.open), last = num(st.last);
    if (sess === 'PRE_OPEN' || sess === 'ATO') m.ato = { open, vol };
    else if (m.ato && !this.feedPx.has(`${k}|ATO`) && open && open !== m.ato.open && vol > m.ato.vol) this.feedPx.set(`${k}|ATO`, open);
    if (sess === 'ATC') m.atc = { vol };
    else if (sess === 'CLOSED' && m.atc && !this.feedPx.has(`${k}|ATC`) && last && vol > m.atc.vol) this.feedPx.set(`${k}|ATC`, last);
    this.marks.set(k, m);
    if (this.marks.size > 3000) this.marks.delete(this.marks.keys().next().value);
    if (this.feedPx.size > 3000) this.feedPx.delete(this.feedPx.keys().next().value);
  }

  /** Giá khớp ATO/ATC hôm nay: { px } | { wait: true } (chưa có dữ liệu) | { none: true } (phiên không có khớp) */
  auctPrice(sym, ex, kind) {
    const today = vnDate(), key = `${today}|${sym}|${kind}`;
    const c = this.apx.get(key);
    if (c?.px) return { px: c.px };
    const fp = this.feedPx.get(key);
    if (fp) return { px: fp };
    const end = kind === 'ATO' ? atoEnd(ex) : atcEnd(ex);
    // nến 1 phút có thể có trễ vài phút: chỉ coi là "không khớp" khi đã quá 30 phút sau khi hết phiên mà không nguồn nào có giá
    const late = end == null || this.minute() >= end + 30;
    if (c && (c.pending || Date.now() - c.at < 20_000)) return c.pending || !late ? { wait: true } : { none: true };
    let r;
    try { r = this.auctionPx(sym, ex, kind); } catch { r = null; }
    if (r && typeof r.then === 'function') {
      const e = { at: Date.now(), pending: true }; this.apx.set(key, e);
      r.then((px) => { e.px = num(px) || null; }).catch(() => {}).finally(() => { e.pending = false; e.at = Date.now(); if (e.px) this.auctionCheck(); });
      if (this.apx.size > 3000) this.apx.delete(this.apx.keys().next().value);
      return { wait: true };
    }
    const px = num(r) || null;
    this.apx.set(key, { at: Date.now(), px });
    return px ? { px } : late ? { none: true } : { wait: true };
  }

  /**
   * Khớp lệnh định kỳ:
   *  - Hết phiên ATO (phái sinh 9:00, HOSE 9:15): lệnh ATO và lệnh LO vào sổ trước đó có giá phù hợp khớp tại giá khớp ATO
   *    thật của sàn; lệnh ATO không khớp bị huỷ. Trước giờ đó lệnh chỉ nằm chờ.
   *  - Hết phiên ATC (14:45, HOSE/HNX/phái sinh): lệnh ATC và lệnh LO còn chờ có giá phù hợp khớp tại giá khớp ATC;
   *    lệnh ATC không khớp bị huỷ. UPCOM không có ATC.
   *  - Trong phiên ATO/ATC không khớp liên tục.
   */
  auction(a, o, st, sess) {
    const today = vnDate();
    if (o.status !== 'PENDING' || o.day > today) return;
    const ex = st.ex;
    const cross = (px) => o.type === 'ATO' || o.type === 'ATC' || (o.side === 'B' ? o.price >= px - 1e-9 : o.price <= px + 1e-9);
    if (o.auct === 'ATO' && o.day === today && !['PRE_OPEN', 'ATO'].includes(sess)) {
      const r = this.auctPrice(o.sym, ex, 'ATO');
      if (r.wait) return; // chưa có giá khớp ATO: chờ (lệnh LO cũng chưa khớp liên tục)
      delete o.auct;
      if (r.px && cross(r.px)) { this.fill(a, o, r.px, st); o.note = `Khớp phiên ATO giá ${r.px}`; return; }
      if (o.type === 'ATO') { o.status = 'CANCELLED'; o.note = r.px ? 'Lệnh ATO không khớp → tự huỷ sau phiên mở cửa' : 'Phiên ATO không có khớp lệnh → lệnh ATO tự huỷ'; }
      this.touch(a);
    }
    if (sess === 'CLOSED' && HAS_ATC(ex) && o.atcDay !== today && (o.type === 'ATC' || o.type === 'LO')) {
      const r = this.auctPrice(o.sym, ex, 'ATC');
      if (r.wait) return;
      o.atcDay = today;
      if (r.px && cross(r.px)) { this.fill(a, o, r.px, st); o.note = `Khớp phiên ATC giá ${r.px}`; return; }
      if (o.type === 'ATC') { o.status = 'CANCELLED'; o.note = r.px ? 'Lệnh ATC không khớp → tự huỷ cuối phiên' : 'Phiên ATC không có khớp lệnh → lệnh ATC tự huỷ'; }
      this.touch(a);
    }
  }
  auctionCheck() {
    for (const a of this.accounts.values()) for (const o of a.orders) {
      if (o.status !== 'PENDING') continue;
      const st = this.store.stocks.get(o.sym);
      if (st) this.auction(a, o, st, this.exSess(st.ex));
    }
  }

  cancel(username, id) {
    const a = this.get(username);
    const o = a.orders.find((x) => x.id === id);
    if (!o) throw err(404, 'Không tìm thấy lệnh');
    if (o.status !== 'PENDING' && o.status !== 'WAITING') throw err(400, 'Lệnh đã khớp, đã kích hoạt hoặc đã huỷ');
    if (o.status === 'PENDING' && o.day === vnDate()) {
      const ex = this.store.stocks.get(o.sym)?.ex, sess = ex && this.exSess(ex);
      if (sess === 'ATO' || sess === 'ATC') throw err(400, `Không được huỷ lệnh trong ${SESS_VN[sess]} của sàn ${EX_VN(ex)}`);
    }
    o.status = 'CANCELLED'; o.note = 'Huỷ bởi người dùng';
    this.touch(a);
    return o;
  }

  // ---------- khớp lệnh
  matchSym(sym) {
    const st = this.store.stocks.get(sym), users = this.bySym.get(sym);
    if (!st || !users) return;
    const sess = this.exSess(st.ex), today = vnDate();
    this.observe(st, sess, today);
    for (const u of [...users]) {
      const a = this.accounts.get(u);
      if (a) for (const o of a.orders) if (o.sym === sym && o.status === 'PENDING') this.auction(a, o, st, sess); // khớp định kỳ trước
      if (sess !== 'CONT') { if (!a) users.delete(u); continue; } // chỉ khớp liên tục / kích hoạt lệnh điều kiện trong phiên liên tục
      if (a) this.checkConds(a, st);
      const pend = a ? a.orders.filter((o) => o.sym === sym && o.status === 'PENDING' && o.day <= today && !o.auct && o.type !== 'ATO' && o.type !== 'ATC') : [];
      const waiting = a ? a.orders.some((o) => o.sym === sym && (o.status === 'WAITING' || (o.status === 'PENDING' && (o.type === 'ATO' || o.type === 'ATC')))) : false;
      if (!pend.length && !waiting) { users.delete(u); continue; }
      for (const o of pend.reverse()) this.tryMatch(a, o, st, false);
    }
    if (!users.size) this.bySym.delete(sym);
  }

  tryMatch(a, o, st, atPlace) {
    const lvl = (side) => { const l = (side === 'a' ? st.a : st.b)?.[0]; return l && typeof l[0] === 'number' ? l[0] : 0; };
    const ask = lvl('a'), bid = lvl('b'), last = num(st.last);
    let px = 0;
    if (MARKET_TYPES.includes(o.type)) {
      px = o.side === 'B' ? ask : bid;
      if (!px) {
        if (o.type === 'MOK' || o.type === 'MAK') { o.status = 'CANCELLED'; o.note = `${o.type}: không có đối ứng để khớp ngay → huỷ`; this.touch(a); return false; }
        // MP / MTL: phần chưa khớp chuyển thành lệnh LO tại giá khớp gần nhất
        if (last) { o.type = 'LO'; o.price = last; o.note = `Chuyển thành LO giá ${last} (không có đối ứng)`; this.touch(a); }
        return false;
      }
    }
    else if (o.side === 'B') { if (ask && ask <= o.price) px = ask; else if (!atPlace && last && last <= o.price) px = o.price; }
    else { if (bid && bid >= o.price) px = bid; else if (!atPlace && last && last >= o.price) px = o.price; }
    if (!px) return false;
    this.fill(a, o, px, st);
    return true;
  }

  fill(a, o, px, st) {
    const qty = o.qty - o.filled;
    const t = { id: crypto.randomUUID().slice(0, 8), at: Date.now(), orderId: o.id, market: o.market, sym: o.sym, side: o.side, qty, price: px, fee: 0, tax: 0, pnl: 0 };
    if (o.market === 'stock') {
      const value = qty * px * 1000;
      if (o.side === 'B') {
        t.fee = round(value * RULES.feeBuy);
        const p = (a.stocks[o.sym] ||= { qty: 0, avg: 0, lots: [] });
        p.avg = (p.avg * p.qty + px * qty + t.fee / 1000) / (p.qty + qty); // giá vốn gồm phí mua
        p.qty += qty; p.lots.push({ qty, day: vnDate() });
        this.ledger(a, 'BUY', -value, `Mua ${qty.toLocaleString('vi-VN')} ${o.sym} giá ${px}`, t.id);
        this.ledger(a, 'FEE', -t.fee, `Phí mua ${o.sym} (${RULES.feeBuy * 100}%)`, t.id);
      } else {
        const p = a.stocks[o.sym];
        t.fee = round(value * RULES.feeSell); t.tax = round(value * RULES.taxSell);
        t.pnl = round((px - p.avg) * qty * 1000 - t.fee - t.tax);
        p.qty -= qty;
        let left = qty;
        const today = vnDate();
        for (const l of p.lots) { if (!left) break; if (addTradingDays(l.day, 2) > today) continue; const k = Math.min(l.qty, left); l.qty -= k; left -= k; }
        p.lots = p.lots.filter((l) => l.qty > 0);
        if (p.qty <= 0) delete a.stocks[o.sym];
        a.realized += t.pnl;
        this.ledger(a, 'SELL', value, `Bán ${qty.toLocaleString('vi-VN')} ${o.sym} giá ${px}`, t.id);
        this.ledger(a, 'FEE', -t.fee, `Phí bán ${o.sym} (${RULES.feeSell * 100}%)`, t.id);
        this.ledger(a, 'TAX', -t.tax, `Thuế TNCN bán ${o.sym} (${RULES.taxSell * 100}%)`, t.id);
      }
    } else {
      const dir = o.side === 'B' ? 1 : -1;
      t.fee = qty * RULES.psFee; t.tax = round(qty * px * RULES.psMult * RULES.psIM * RULES.psTax / 2);
      const p = (a.ps[o.sym] ||= { qty: 0, avg: 0, code: st.code || '' });
      let rem = qty;
      if (p.qty && Math.sign(p.qty) === -dir) { // đóng (một phần) vị thế ngược chiều
        const close = Math.min(rem, Math.abs(p.qty));
        t.pnl = round((px - p.avg) * close * Math.sign(p.qty) * RULES.psMult);
        p.qty += dir * close; rem -= close;
        a.realized += t.pnl;
        this.ledger(a, 'PS_PNL', t.pnl, `Lãi/lỗ đóng ${close} HĐ ${o.sym} (${p.avg.toFixed(1)} → ${px})`, t.id);
        if (!p.qty) p.avg = 0;
      }
      if (rem) { p.avg = (p.avg * Math.abs(p.qty) + px * rem) / (Math.abs(p.qty) + rem); p.qty += dir * rem; }
      if (!p.qty) delete a.ps[o.sym];
      this.ledger(a, 'FEE', -t.fee, `Phí giao dịch ${qty} HĐ ${o.sym}`, t.id);
      this.ledger(a, 'TAX', -t.tax, `Thuế phái sinh ${qty} HĐ ${o.sym}`, t.id);
    }
    a.fees += t.fee + t.tax;
    o.filled = o.qty; o.avgFill = px; o.status = 'FILLED'; o.filledAt = Date.now();
    a.trades.unshift(t);
    if (a.trades.length > MAX_TRADES) a.trades.length = MAX_TRADES;
    this.touch(a);
    this.emit(a.username, { type: 'fill', order: o, trade: t });
  }

  /** Sang ngày mới: lệnh chưa khớp hết hiệu lực; lưu NAV cuối ngày để vẽ biểu đồ hiệu quả */
  dayRoll() {
    const today = vnDate();
    for (const a of this.accounts.values()) {
      if (a.day === today) continue;
      for (const o of a.orders) if ((o.status === 'PENDING' || o.status === 'WAITING') && o.day < today && (!o.validUntil || o.validUntil < today)) { o.status = 'EXPIRED'; o.note = o.validUntil ? `Hết hiệu lực (GTD đến ${o.validUntil})` : 'Hết hiệu lực cuối ngày'; }
      a.nav.push({ day: a.day, nav: Math.round(this.nav(a)) });
      if (a.nav.length > 400) a.nav.shift();
      a.day = today; this.touch(a);
    }
  }
  nav(a) { return a.cash + this.stockValue(a) + this.psUnreal(a); }

  /** Toàn bộ thông tin tài khoản cho màn hình giao dịch */
  /** since = bản tài khoản trình duyệt đang có (rev): nếu không đổi thì bỏ các danh sách lịch sử nặng (tiết kiệm băng thông) */
  view(username, since) {
    const a = this.get(username), today = vnDate(), holds = this.holds(a);
    const rev = a.updatedAt || 0, same = since && Number(since) === rev;
    const stocks = Object.entries(a.stocks).map(([sym, p]) => {
      const st = this.store.stocks.get(sym), last = num(st?.last) || num(st?.ref) || p.avg;
      const avail = this.stockAvail(p, today);
      const value = p.qty * last * 1000, cost = p.qty * p.avg * 1000;
      return { sym, ex: st?.ex || '', qty: p.qty, avail: Math.max(0, avail - (holds.shares[sym] || 0)), pending: p.qty - avail, avg: round(p.avg, 3), last, ref: num(st?.ref),
        value, cost, pnl: value - cost, pnlPct: cost ? ((value - cost) / cost) * 100 : 0,
        lots: p.lots.map((l) => ({ ...l, availOn: addTradingDays(l.day, 2) })) };
    });
    const ps = Object.entries(a.ps).map(([sym, p]) => {
      const st = this.store.stocks.get(sym), last = num(st?.last) || p.avg;
      return { sym, code: st?.code || p.code, side: p.qty > 0 ? 'LONG' : 'SHORT', qty: Math.abs(p.qty), avg: round(p.avg, 2), last,
        pnl: (last - p.avg) * p.qty * RULES.psMult, margin: Math.abs(p.qty) * last * RULES.psMult * RULES.psIM };
    });
    const stockValue = stocks.reduce((s, x) => s + x.value, 0), psUnreal = ps.reduce((s, x) => s + x.pnl, 0), psMargin = ps.reduce((s, x) => s + x.margin, 0);
    const nav = a.cash + stockValue + psUnreal;
    const prevNav = a.nav.length ? a.nav[a.nav.length - 1].nav : a.capital;
    return {
      username, capital: a.capital, createdAt: a.createdAt, resets: a.resets || 0, resetReq: a.resetReq || null, rules: RULES, sessions: Object.fromEntries(['HOSE', 'HNX', 'UPCOM', 'PS'].map((ex) => [ex, this.exSess(ex)])),
      cash: a.cash, buyingPower: this.buyingPower(a), holdCash: holds.cash, stockValue, psUnreal, psMargin, nav,
      pnl: nav - a.capital, pnlPct: ((nav - a.capital) / a.capital) * 100, todayPnl: nav - prevNav, realized: a.realized, fees: a.fees,
      stocks, ps, rev,
      ...(same ? { partial: true } : {
        orders: a.orders.filter((o) => o.day === today || o.status === 'PENDING' || o.status === 'WAITING').slice(0, 200), orderTypes: ORDER_TYPES,
        orderHistory: a.orders.slice(0, 300), trades: a.trades.slice(0, 300), ledger: a.ledger.slice(0, 500),
        navHistory: [...a.nav, { day: today, nav: Math.round(nav) }],
        stats: this.stats(a),
      }),
    };
  }

  /** Thống kê hiệu quả: số lệnh bán/đóng có lãi, tỷ lệ thắng, lãi/lỗ lớn nhất */
  stats(a) {
    const closed = a.trades.filter((t) => t.pnl !== 0 || (t.market === 'stock' && t.side === 'S'));
    const wins = closed.filter((t) => t.pnl > 0), losses = closed.filter((t) => t.pnl < 0);
    const sum = (l) => l.reduce((s, t) => s + t.pnl, 0);
    let peak = a.capital, mdd = 0;
    for (const p of a.nav) { peak = Math.max(peak, p.nav); mdd = Math.min(mdd, (p.nav - peak) / peak); }
    return { trades: a.trades.length, closed: closed.length, wins: wins.length, losses: losses.length, winRate: closed.length ? (wins.length / closed.length) * 100 : 0,
      avgWin: wins.length ? sum(wins) / wins.length : 0, avgLoss: losses.length ? sum(losses) / losses.length : 0,
      best: wins.length ? Math.max(...wins.map((t) => t.pnl)) : 0, worst: losses.length ? Math.min(...losses.map((t) => t.pnl)) : 0, maxDrawdown: mdd * 100 };
  }

  /** Bảng xếp hạng hiệu quả (ẩn danh một phần) */
  leaderboard() {
    return [...this.accounts.values()].map((a) => {
      const nav = this.nav(a);
      return { user: a.username, pnlPct: ((nav - a.capital) / a.capital) * 100, nav, trades: a.trades.length, since: a.createdAt };
    }).filter((x) => x.trades > 0).sort((x, y) => y.pnlPct - x.pnlPct).slice(0, 50);
  }
}
