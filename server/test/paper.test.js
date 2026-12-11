import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PaperTrading, addTradingDays, tickOf } from '../src/paper.js';

const mkStore = () => {
  const s = new EventEmitter(); s.stocks = new Map();
  s.set = (sym, p) => { s.stocks.set(sym, { s: sym, ...s.stocks.get(sym), ...p }); s.emit('stock', s.stocks.get(sym)); };
  return s;
};
const storage = { paperLoadAll: async () => [], paperSave: async () => {} };
const quiet = { info() {}, warn() {} };
const auctionPxOf = (st) => (sym, ex, kind) => (kind === 'ATO' ? st.stocks.get(sym)?.open : st.stocks.get(sym)?.last) || null;

test('bước giá, ngày T+2', () => {
  assert.equal(tickOf('HOSE', 9.5), 0.01); assert.equal(tickOf('HOSE', 25), 0.05); assert.equal(tickOf('HOSE', 60), 0.1); assert.equal(tickOf('HNX', 25), 0.1);
  assert.equal(addTradingDays('2026-12-04', 2), '2026-12-08'); // thứ Sáu + 2 ngày làm việc = thứ Ba
});

test('cổ phiếu: mua LO khớp ngay theo giá bán tốt nhất, phí, T+2, bán có thuế', async () => {
  const st = mkStore(), pt = new PaperTrading(st, storage, quiet, { exSess: () => 'CONT' });
  await pt.init();
  st.set('FPT', { ex: 'HOSE', ref: 100, ceil: 107, floor: 93, last: 100, a: [[100.1, 5000]], b: [[100, 3000]] });
  assert.throws(() => pt.place('u', { sym: 'FPT', side: 'B', price: 100.05, qty: 100 }), /Bước giá/);
  assert.throws(() => pt.place('u', { sym: 'FPT', side: 'B', price: 108, qty: 100 }), /Sàn 93 – Trần 107/);
  assert.throws(() => pt.place('u', { sym: 'FPT', side: 'B', price: 100, qty: 150 }), /bội số của 100/);
  assert.throws(() => pt.place('u', { sym: 'FPT', side: 'B', price: 100, qty: 200_000 }), /Không đủ sức mua/);
  const o = pt.place('u', { sym: 'FPT', side: 'B', price: 101, qty: 1000 });
  assert.equal(o.status, 'FILLED'); assert.equal(o.avgFill, 100.1); // khớp tại giá bán tốt nhất
  const v = pt.view('u');
  assert.equal(v.cash, 1e9 - 100.1 * 1000 * 1000 - 100.1 * 1000 * 1000 * 0.0015);
  assert.equal(v.stocks[0].qty, 1000); assert.equal(v.stocks[0].avail, 0); assert.equal(v.stocks[0].pending, 1000);
  assert.throws(() => pt.place('u', { sym: 'FPT', side: 'S', price: 100, qty: 100 }), /chờ về T\+2/);
  // giả lập đã qua T+2
  pt.get('u').stocks.FPT.lots[0].day = '2020-01-01';
  const s1 = pt.place('u', { sym: 'FPT', side: 'S', price: 105, qty: 1000 });
  assert.equal(s1.status, 'PENDING'); // giá mua tốt nhất 100 < 105 => chờ
  st.set('FPT', { last: 105, b: [[104.9, 100]] }); // thị trường khớp 105 => lệnh chờ khớp tại 105
  assert.equal(pt.get('u').orders[0].status, 'FILLED');
  const t = pt.get('u').trades[0];
  assert.equal(t.tax, 105000 * 1000 * 0.001); assert.ok(t.pnl > 0);
  assert.equal(pt.view('u').stocks.length, 0);
});

test('phái sinh: Long rồi Short đóng vị thế, lãi lỗ theo điểm × 100.000', async () => {
  const st = mkStore(), pt = new PaperTrading(st, storage, quiet, { exSess: () => 'CONT' });
  await pt.init();
  st.set('VN30F1M', { ex: 'PS', ref: 1750, ceil: 1872.5, floor: 1627.5, last: 1750, a: [[1750.2, 10]], b: [[1750, 10]] });
  assert.throws(() => pt.place('u', { market: 'stock', sym: 'VN30F1M', side: 'B', price: 1750, qty: 1 }), /phái sinh/);
  pt.place('u', { market: 'ps', sym: 'VN30F1M', side: 'B', type: 'MTL', qty: 2 });
  let v = pt.view('u');
  assert.equal(v.ps[0].side, 'LONG'); assert.equal(v.ps[0].qty, 2); assert.equal(v.ps[0].avg, 1750.2);
  st.set('VN30F1M', { last: 1760, b: [[1760, 10]], a: [[1760.1, 5]] });
  v = pt.view('u');
  assert.ok(Math.abs(v.psUnreal - (1760 - 1750.2) * 2 * 100000) < 1e-6);
  pt.place('u', { market: 'ps', sym: 'VN30F1M', side: 'S', type: 'MTL', qty: 3 }); // đóng 2 Long + mở 1 Short
  v = pt.view('u');
  assert.equal(v.ps[0].side, 'SHORT'); assert.equal(v.ps[0].qty, 1);
  assert.ok(Math.abs(pt.get('u').trades[0].pnl - (1760 - 1750.2) * 2 * 100000) < 1);
});

test('loại lệnh theo sàn: HOSE có MP/ATO/ATC, HNX có MOK/MAK/MTL, UPCOM chỉ LO; ATO/ATC khớp theo phiên', async () => {
  const st = mkStore(); let sess = 'PRE_OPEN';
  const pt = new PaperTrading(st, storage, quiet, { exSess: () => sess, auctionPx: auctionPxOf(st) });
  await pt.init();
  st.set('FPT', { ex: 'HOSE', ref: 100, ceil: 107, floor: 93, last: 100, open: 0, a: [[100.1, 500]], b: [[100, 500]] });
  st.set('SHS', { ex: 'HNX', ref: 20, ceil: 22, floor: 18, last: 20, a: [], b: [[19.9, 500]] });
  st.set('ABC', { ex: 'UPCOM', ref: 10, ceil: 11.5, floor: 8.5, last: 10, a: [[10.1, 500]], b: [] });
  assert.throws(() => pt.place('u', { sym: 'ABC', side: 'B', type: 'MP', qty: 100 }), /UPCOM không có lệnh MP/);
  assert.throws(() => pt.place('u', { sym: 'SHS', side: 'B', type: 'ATO', qty: 100 }), /HNX không có lệnh ATO/);
  const ato = pt.place('u', { sym: 'FPT', side: 'B', type: 'ATO', qty: 100 });
  assert.equal(ato.status, 'PENDING'); assert.equal(ato.price, 107); // giữ tiền theo giá trần
  sess = 'CONT'; st.set('FPT', { open: 100.5, last: 100.5 }); pt.auctionCheck();
  assert.equal(ato.status, 'FILLED'); assert.equal(ato.avgFill, 100.5); // khớp giá mở cửa
  // HNX: MOK không có đối ứng => huỷ; MTL không có đối ứng => chuyển LO giá khớp gần nhất
  const mok = pt.place('u', { sym: 'SHS', side: 'B', type: 'MOK', qty: 100 });
  assert.equal(mok.status, 'CANCELLED');
  const mtl = pt.place('u', { sym: 'SHS', side: 'B', type: 'MTL', qty: 100 });
  assert.equal(mtl.type, 'LO'); assert.equal(mtl.price, 20); assert.equal(mtl.status, 'PENDING');
  // ATC khớp giá đóng cửa sau 14:45
  const atc = pt.place('u', { sym: 'FPT', side: 'B', type: 'ATC', qty: 100 });
  sess = 'CLOSED'; st.set('FPT', { last: 101 }); pt.auctionCheck();
  assert.equal(atc.status, 'FILLED'); assert.equal(atc.avgFill, 101);
});

test('lệnh điều kiện: dừng mua, chốt lời/cắt lỗ, trailing stop; GTD; xin cấp lại vốn chờ duyệt', async () => {
  const st = mkStore();
  const pt = new PaperTrading(st, storage, quiet, { exSess: () => 'CONT' });
  await pt.init();
  st.set('HPG', { ex: 'HOSE', ref: 20, ceil: 21.4, floor: 18.6, last: 20, a: [[20.05, 9e5]], b: [[20, 9e5]] });
  assert.throws(() => pt.place('u', { sym: 'HPG', side: 'B', type: 'STOP', trigger: 19.5, qty: 100 }), /phải cao hơn/);
  const stop = pt.place('u', { sym: 'HPG', side: 'B', type: 'STOP', trigger: 20.5, subType: 'MP', qty: 1000 });
  assert.equal(stop.status, 'WAITING');
  st.set('HPG', { last: 20.3, a: [[20.35, 9e5]], b: [[20.3, 9e5]] }); assert.equal(stop.status, 'WAITING');
  st.set('HPG', { last: 20.5, a: [[20.55, 9e5]], b: [[20.5, 9e5]] });
  assert.equal(stop.status, 'TRIGGERED');
  assert.equal(pt.get('u').orders.find((o) => o.id === stop.child).avgFill, 20.55);
  // T+2 đã về để thử lệnh bán điều kiện
  pt.get('u').stocks.HPG.lots[0].day = '2020-01-01';
  const tpsl = pt.place('u', { sym: 'HPG', side: 'S', type: 'TPSL', tp: 21, sl: 20, qty: 500 });
  const gtd = addTradingDays(new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10), 5);
  const trail = pt.place('u', { sym: 'HPG', side: 'S', type: 'TRAIL', trail: 0.4, qty: 500, validUntil: gtd }).id;
  assert.ok(/GTD|30 ngày/.test((() => { try { pt.place('u', { sym: 'HPG', side: 'S', type: 'TRAIL', trail: 0.4, qty: 100, validUntil: '2099-01-01' }); } catch (e) { return e.message; } })()));
  st.set('HPG', { last: 20.9, b: [[20.9, 9e5]] }); // đỉnh 20.9
  st.set('HPG', { last: 21.0, b: [[21.0, 9e5]] }); // chạm TP => bán 500
  assert.equal(tpsl.status, 'TRIGGERED');
  st.set('HPG', { last: 20.6, b: [[20.6, 9e5]] }); // cách đỉnh 21.0 đúng 0.4 => trailing kích hoạt
  assert.equal(pt.get('u').orders.find((o) => o.id === trail).status, 'TRIGGERED');
  assert.equal(pt.view('u').stocks.length, 0);
  // xin cấp lại vốn
  pt.requestReset('u', 500e6, 'thử lại');
  assert.throws(() => pt.requestReset('u', 1e9), /đang chờ duyệt/);
  assert.equal(pt.resetRequests()[0].status, 'PENDING');
  await pt.resolveReset('u', true, 'admin');
  const v = pt.view('u'); assert.equal(v.capital, 500e6); assert.equal(v.cash, 500e6); assert.equal(v.resetReq.status, 'APPROVED');
});

test('phiên theo từng sàn: phái sinh trong ATC không khớp liên tục, không đặt lệnh thị trường, khớp giá đóng cửa sau 14:45', async () => {
  const st = mkStore(); const ses = { PS: 'ATC', HOSE: 'ATC', HNX: 'ATC', UPCOM: 'CONT' };
  const pt = new PaperTrading(st, storage, quiet, { exSess: (ex) => ses[ex], auctionPx: auctionPxOf(st) });
  await pt.init();
  st.set('VN30F1M', { ex: 'PS', ref: 1300, ceil: 1391, floor: 1209, last: 1300, a: [[1300.5, 50]], b: [[1300, 50]] });
  st.set('ABC', { ex: 'UPCOM', ref: 10, ceil: 11.5, floor: 8.5, last: 10, a: [[10.1, 500]], b: [[10, 500]] });
  assert.throws(() => pt.place('u', { market: 'ps', sym: 'VN30F1M', side: 'S', type: 'MTL', qty: 1 }), /chỉ đặt được trong phiên khớp lệnh liên tục/);
  const lo = pt.place('u', { market: 'ps', sym: 'VN30F1M', side: 'S', type: 'LO', price: 1299, qty: 1 });
  assert.equal(lo.status, 'PENDING'); // bid 1300 >= 1299 nhưng đang ATC => không khớp ngay
  st.set('VN30F1M', { last: 1298, b: [[1298, 50]] }); assert.equal(lo.status, 'PENDING');
  assert.throws(() => pt.cancel('u', lo.id), /Không được huỷ lệnh trong phiên ATC/);
  const atc = pt.place('u', { market: 'ps', sym: 'VN30F1M', side: 'S', type: 'ATC', qty: 1 });
  // UPCOM vẫn khớp liên tục đến 15:00
  const up = pt.place('u', { sym: 'ABC', side: 'B', type: 'LO', price: 10.1, qty: 100 });
  assert.equal(up.status, 'FILLED');
  ses.PS = 'CLOSED'; st.set('VN30F1M', { last: 1301 }); pt.auctionCheck();
  assert.equal(lo.status, 'FILLED'); assert.equal(lo.avgFill, 1301); // khớp giá đóng cửa
  assert.equal(atc.status, 'FILLED'); assert.equal(atc.avgFill, 1301);
  // ngoài giờ: lệnh LO được nhận cho phiên kế tiếp, không khớp hôm nay
  const nxt = pt.place('u', { market: 'ps', sym: 'VN30F1M', side: 'B', type: 'LO', price: 1301, qty: 1 });
  assert.notEqual(nxt.day, atc.day); assert.equal(nxt.status, 'PENDING');
  pt.auctionCheck(); assert.equal(nxt.status, 'PENDING');
  // hết ATO: lệnh ATO không khớp được (không có giá mở cửa) sẽ bị huỷ khi đóng cửa
});

test('ATO: không khớp trước khi hết phiên ATO; khớp đúng giá ATO của sàn, không dùng giá mở cửa cũ của bảng giá', async () => {
  const st = mkStore(); let sess = 'ATO'; let atoPx = null;
  const pt = new PaperTrading(st, storage, quiet, { exSess: () => sess, auctionPx: () => atoPx, minute: () => 541 });
  await pt.init();
  // bảng giá đầu ngày còn "giá mở cửa" của phiên hôm qua (1765.5)
  st.set('VN30F1M', { ex: 'PS', ref: 1770, ceil: 1893.9, floor: 1646.1, last: 1770, open: 1765.5, a: [[1770.5, 5]], b: [[1770, 5]] });
  const o = pt.place('u', { market: 'ps', sym: 'VN30F1M', side: 'B', type: 'ATO', qty: 5 });
  const lo = pt.place('u', { market: 'ps', sym: 'VN30F1M', side: 'S', type: 'LO', price: 1740, qty: 1 });
  pt.auctionCheck(); st.set('VN30F1M', { last: 1768 });
  assert.equal(o.status, 'PENDING'); assert.equal(lo.status, 'PENDING'); // 8:54 — đang phiên ATO: chưa khớp
  sess = 'CONT'; pt.auctionCheck(); st.set('VN30F1M', { last: 1749 });
  assert.equal(o.status, 'PENDING'); // 9:00 nhưng chưa có giá khớp ATO thật => chờ, không khớp theo giá cũ
  atoPx = 1746.4; pt.apx.clear(); pt.auctionCheck();
  assert.equal(o.status, 'FILLED'); assert.equal(o.avgFill, 1746.4);
  assert.equal(lo.status, 'FILLED'); assert.equal(lo.avgFill, 1746.4); // LO bán 1740 ≤ giá ATO => khớp tại giá ATO
});

test('ATC: nến 1 phút chưa có => không huỷ vội; lấy giá ATC từ bảng giá realtime khi tổng KL tăng sau 14:45', async () => {
  const st = mkStore(); let sess = 'CONT'; let min = 860;
  const pt = new PaperTrading(st, storage, quiet, { exSess: () => sess, auctionPx: () => null, minute: () => min });
  await pt.init();
  st.set('VN30F1M', { ex: 'PS', ref: 1770, ceil: 1893.9, floor: 1646.1, last: 1757.3, open: 1746.4, totVol: 220000, a: [[1757.5, 5]], b: [[1757.3, 5]] });
  const atc = pt.place('u', { market: 'ps', sym: 'VN30F1M', side: 'B', type: 'ATC', qty: 30 });
  sess = 'ATC'; min = 875; st.set('VN30F1M', { last: 1756 }); assert.equal(atc.status, 'PENDING');
  sess = 'CLOSED'; min = 886; pt.auctionCheck(); assert.equal(atc.status, 'PENDING'); // 14:46 chưa có giá => chờ
  min = 892; pt.apx.clear(); pt.auctionCheck(); assert.equal(atc.status, 'PENDING'); // 14:52 vẫn chờ (trước đây bị huỷ)
  st.set('VN30F1M', { last: 1755.3, totVol: 227592 }); // bảng giá: khớp ATC 1755.3
  assert.equal(atc.status, 'FILLED'); assert.equal(atc.avgFill, 1755.3);
  // phiên ATC không có khớp lệnh: quá 30 phút sau mới huỷ
  const st2 = mkStore(); let m2 = 900;
  const pt2 = new PaperTrading(st2, storage, quiet, { exSess: () => 'ATC', auctionPx: () => null, minute: () => m2 });
  await pt2.init();
  st2.set('VN30F1M', { ex: 'PS', ref: 1770, ceil: 1893.9, floor: 1646.1, last: 1757.3, totVol: 1, a: [], b: [] });
  const o2 = pt2.place('u', { market: 'ps', sym: 'VN30F1M', side: 'B', type: 'ATC', qty: 1 });
  pt2.exSess = () => 'CLOSED'; pt2.auctionCheck(); assert.equal(o2.status, 'PENDING');
  m2 = 916; pt2.apx.clear(); pt2.auctionCheck(); assert.equal(o2.status, 'CANCELLED');
});
