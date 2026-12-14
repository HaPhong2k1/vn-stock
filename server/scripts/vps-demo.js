// Demo kết nối nguồn dữ liệu VPS (REST + socket.io realtime).
// Chạy trong thư mục server:   node scripts/vps-demo.js FPT,HPG,SSI
// Xem hướng dẫn: docs/HUONG-DAN-API-VPS.md
import { io } from 'socket.io-client';

const REST = 'https://bgapidatafeed.vps.com.vn';
const SOCKET = 'https://bgdatafeed.vps.com.vn';
const syms = (process.argv[2] || 'FPT,HPG,SSI').toUpperCase().split(',');
const SECONDS = Number(process.argv[3] || 20);

const getJSON = async (path) => {
  const r = await fetch(REST + path, { signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${path}`);
  return r.json();
};
const lv = (s) => { const [p, v] = String(s || '').split('|'); return `${p}x${Number(v) * 10}`; };

// 1) REST: ảnh chụp (snapshot) hiện tại
console.log('--- REST snapshot ---');
for (const x of await getJSON(`/getliststockdata/${syms.join(',')}`)) {
  console.log(`${x.sym.padEnd(5)} TC ${x.r}  Trần ${x.c}  Sàn ${x.f}  Khớp ${x.lastPrice}  KL ${x.lot * 10}`
    + `  | Mua ${lv(x.g1)}  Bán ${lv(x.g4)}`);
}
const idx = await getJSON('/getlistindexdetail/10,11');
for (const x of idx) console.log(`Chỉ số ${x.mc === '10' ? 'VNINDEX' : 'VN30'}: ${x.cIndex}  (${String(x.ot).split('|').slice(0, 2).join(' ')})`);

// 2) Socket.io v4: nhận cập nhật realtime
console.log(`\n--- Socket realtime (${SECONDS}s) ---`);
const s = io(SOCKET, { transports: ['websocket'], reconnection: true });
s.on('connect', () => {
  console.log('Đã kết nối socket, id =', s.id);
  s.emit('regs', JSON.stringify({ action: 'join', list: syms.join(',') }));
});
s.on('connect_error', (e) => console.log('Lỗi kết nối:', e.message, e.description?.message || ''));
s.on('stock', ({ data: x }) => {
  if (Number(x.id) === 3220) console.log(`[khớp] ${x.sym} ${x.lastPrice} x ${x.lastVol * 10} (${x.side === 'B' ? 'mua chủ động' : x.side === 'S' ? 'bán chủ động' : '?'}) lúc ${x.time}`);
});
s.on('board', ({ data: x }) => {
  console.log(`[bảng giá] ${x.sym} ${x.side === 'B' ? 'Dư mua' : 'Dư bán'}: ${lv(x.g1)} | ${lv(x.g2)} | ${lv(x.g3)}`);
});
s.on('index', ({ data: x }) => console.log(`[chỉ số] mã ${x.mc} = ${x.cIndex ?? ''} ${x.ot ?? ''}`));
setTimeout(() => { s.close(); process.exit(0); }, SECONDS * 1000);
