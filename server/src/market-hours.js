// Lịch giao dịch HOSE/HNX/UPCOM theo giờ Việt Nam (UTC+7)
function vnNow(d = new Date()) {
  const t = new Date(d.getTime() + 7 * 3600_000);
  return { day: t.getUTCDay(), min: t.getUTCHours() * 60 + t.getUTCMinutes() };
}

export function sessionOf(d = new Date()) {
  const { day, min } = vnNow(d);
  if (day === 0 || day === 6) return 'CLOSED';
  if (min >= 9 * 60 && min < 9 * 60 + 15) return 'ATO';
  if (min >= 9 * 60 + 15 && min < 11 * 60 + 30) return 'CONTINUOUS';
  if (min >= 11 * 60 + 30 && min < 13 * 60) return 'BREAK';
  if (min >= 13 * 60 && min < 14 * 60 + 30) return 'CONTINUOUS';
  if (min >= 14 * 60 + 30 && min < 14 * 60 + 45) return 'ATC';
  if (min >= 14 * 60 + 45 && min < 15 * 60) return 'PUT_THROUGH';
  if (min >= 8 * 60 + 30 && min < 9 * 60) return 'PRE_OPEN';
  return 'CLOSED';
}

export function isTradingActive(d = new Date()) {
  return ['ATO', 'CONTINUOUS', 'ATC', 'PUT_THROUGH'].includes(sessionOf(d)) || exSession('PS', d) === 'ATO'; // phái sinh mở ATO từ 8:45
}

/**
 * Phiên giao dịch theo từng sàn (giờ VN, chưa tính ngày lễ):
 *  HOSE : ATO 9:00–9:15 · liên tục 9:15–11:30, 13:00–14:30 · ATC 14:30–14:45 · (thoả thuận đến 15:00)
 *  HNX  : liên tục 9:00–11:30, 13:00–14:30 · ATC 14:30–14:45 · (PLO đến 15:00)
 *  UPCOM: liên tục 9:00–11:30, 13:00–15:00
 *  PS   : ATO 8:45–9:00 · liên tục 9:00–11:30, 13:00–14:30 · ATC 14:30–14:45
 * Trả về: PRE_OPEN (trước giờ mở cửa trong ngày làm việc) | ATO | CONT | BREAK | ATC | CLOSED (sau giờ / cuối tuần)
 */
export const EX_HOURS = {
  HOSE: { ato: [540, 555], am: [555, 690], pm: [780, 870], atc: [870, 885] },
  HNX: { am: [540, 690], pm: [780, 870], atc: [870, 885] },
  UPCOM: { am: [540, 690], pm: [780, 900] },
  PS: { ato: [525, 540], am: [540, 690], pm: [780, 870], atc: [870, 885] },
};
export function exSession(ex, d = new Date()) {
  const { day, min } = vnNow(d);
  if (day === 0 || day === 6) return 'CLOSED';
  const h = EX_HOURS[ex] || EX_HOURS.HOSE;
  const inr = (r) => r && min >= r[0] && min < r[1];
  if (inr(h.ato)) return 'ATO';
  if (inr(h.am) || inr(h.pm)) return 'CONT';
  if (inr(h.atc)) return 'ATC';
  const open = (h.ato || h.am)[0], close = (h.atc || h.pm)[1];
  if (min < open) return 'PRE_OPEN';
  if (min >= close) return 'CLOSED';
  return 'BREAK';
}
/** Phút (giờ VN) kết thúc phiên ATO / ATC của sàn, null nếu sàn không có */
export const atoEnd = (ex) => EX_HOURS[ex]?.ato?.[1] ?? null;
export const atcEnd = (ex) => EX_HOURS[ex]?.atc?.[1] ?? null;
export const vnMinute = (d = new Date()) => vnNow(d).min;
