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

test('bước giá, ngày T+2', () => {
  assert.equal(tickOf('HOSE', 9.5), 0.01); assert.equal(tickOf('HOSE', 25), 0.05); assert.equal(tickOf('HOSE', 60), 0.1); assert.equal(tickOf('HNX', 25), 0.1);
  assert.equal(addTradingDays('2026-12-04', 2), '2026-12-08'); // thứ Sáu + 2 ngày làm việc = thứ Ba
});

test('cổ phiếu: mua LO khớp ngay theo giá bán tốt nhất, phí, T+2, bán có thuế', async () => {
  const st = mkStore(), pt = new PaperTrading(st, storage, quiet, { isOpen: () => true });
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
  const st = mkStore(), pt = new PaperTrading(st, storage, quiet, { isOpen: () => true });
  await pt.init();
  st.set('VN30F1M', { ex: 'PS', ref: 1750, ceil: 1872.5, floor: 1627.5, last: 1750, a: [[1750.2, 10]], b: [[1750, 10]] });
  assert.throws(() => pt.place('u', { market: 'stock', sym: 'VN30F1M', side: 'B', price: 1750, qty: 1 }), /phái sinh/);
  pt.place('u', { market: 'ps', sym: 'VN30F1M', side: 'B', type: 'MP', qty: 2 });
  let v = pt.view('u');
  assert.equal(v.ps[0].side, 'LONG'); assert.equal(v.ps[0].qty, 2); assert.equal(v.ps[0].avg, 1750.2);
  st.set('VN30F1M', { last: 1760, b: [[1760, 10]], a: [[1760.1, 5]] });
  v = pt.view('u');
  assert.ok(Math.abs(v.psUnreal - (1760 - 1750.2) * 2 * 100000) < 1e-6);
  pt.place('u', { market: 'ps', sym: 'VN30F1M', side: 'S', type: 'MP', qty: 3 }); // đóng 2 Long + mở 1 Short
  v = pt.view('u');
  assert.equal(v.ps[0].side, 'SHORT'); assert.equal(v.ps[0].qty, 1);
  assert.ok(Math.abs(pt.get('u').trades[0].pnl - (1760 - 1750.2) * 2 * 100000) < 1);
});
