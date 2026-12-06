// Tilt reminders. Pure functions: they take booked trades (trade_date = the day P&L is booked)
// and return the days worth remembering. No React or Supabase here, so they are easy to test.

export type TiltTrade = { trade_date: string; pnl: number | string };

export type DayResult = { day: string; pnl: number; trades: number };

/** One row per trading day with its net P&L and number of trades. */
export function dayResults(trades: TiltTrade[]): DayResult[] {
  const map = new Map<string, DayResult>();
  for (const t of trades) {
    const d = map.get(t.trade_date) ?? { day: t.trade_date, pnl: 0, trades: 0 };
    d.pnl += Number(t.pnl);
    d.trades += 1;
    map.set(t.trade_date, d);
  }
  return [...map.values()].map(d => ({ ...d, pnl: Math.round(d.pnl * 100) / 100 }));
}

/** Your biggest losing days, worst first. Pass `excludeDay` to leave out today. */
export function worstDays(trades: TiltTrade[], count: number, excludeDay?: string): DayResult[] {
  return dayResults(trades)
    .filter(d => d.pnl < 0 && d.day !== excludeDay)
    .sort((a, b) => a.pnl - b.pnl)
    .slice(0, count);
}

export type BrokenDays = { days: number; pnl: number; tradesOverCap: number };

/**
 * Days where you went past your own limits: more trades than your cap, or a loss bigger than your daily loss limit.
 * Uses your CURRENT limits for every past day, so read it as "by today's rules".
 */
export function brokenLimitDays(trades: TiltTrade[], tradeCap: number, lossLimit: number): BrokenDays {
  const broken = dayResults(trades).filter(d => d.trades > tradeCap || d.pnl <= -Math.abs(lossLimit));
  return {
    days: broken.length,
    pnl: Math.round(broken.reduce((s, d) => s + d.pnl, 0) * 100) / 100,
    tradesOverCap: broken.reduce((s, d) => s + Math.max(0, d.trades - tradeCap), 0),
  };
}

/** The phrase you type to close the STOP screen. Typing it is the point: it makes you say it. */
export const STOP_PHRASE = 'I AM DONE FOR TODAY';
export const phraseMatches = (typed: string) => typed.trim().replace(/\s+/g, ' ').toUpperCase() === STOP_PHRASE;
