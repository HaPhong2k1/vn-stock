export interface TmOptions {
  trend: 'both' | 'd1' | 'h4' | 'any' | 'none'; htfFast: number; htfSlow: number; entryMa: number; exitMa: number;
  align5: boolean; slope: number; exitOnFlip: boolean; stopAtr: number; sessionExit: boolean; feePts: number;
}
export const TM_DEFAULTS: TmOptions;
export interface TmTrade { side: number; time: number; entry: number; exitTime: number; exit: number; why: string; pts: number; bars: number }
export interface TmMark { time: number; type: 'entry' | 'exit' | 'wait'; side: number; price: number; stop?: number; why?: string; pts?: number; h?: number; d?: number }
export interface TmStats { n: number; long: number; short: number; winRate: number; totalPts: number; avgPts: number; avgWin: number; avgLoss: number; profitFactor: number | null; maxDD: number; avgBars: number; vnd: number }
export interface TmState { pos: number; entry: number | null; entryTime: number | null; stop: number | null; upnl: number; ma20: number | null; ma10: number | null; close: number; trend: { dir: number; h: number; d: number } }
type Bar = { time: number; open: number; high: number; low: number; close: number; volume: number };
export function buildTF(m1: Bar[], tf: number | '4H' | '1D'): (Bar & { end: number })[];
export function tmRun(b5: Bar[], h4: Bar[], d1: Bar[], opts?: Partial<TmOptions>): { trades: TmTrade[]; marks: TmMark[]; state: TmState; stats: TmStats };
export function tmStats(trades: TmTrade[]): TmStats;
