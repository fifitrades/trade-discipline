// Notebook maths. Pure functions: notebook entries + booked trades in, "what goes with my good and bad days" out.
// No React or Supabase here, so they are easy to test.

export type Mood = 1 | 2 | 3 | 4 | 5;
export const MOODS: { value: Mood; face: string; label: string }[] = [
  { value: 1, face: '😣', label: 'Awful' },
  { value: 2, face: '😕', label: 'Bad' },
  { value: 3, face: '😐', label: 'Okay' },
  { value: 4, face: '🙂', label: 'Good' },
  { value: 5, face: '😄', label: 'Great' },
];
export const moodInfo = (m: number) => MOODS.find(x => x.value === Math.round(m)) ?? MOODS[2];

/** Quick tags offered in the notebook. You can add your own as well. */
export const PRESET_TAGS = [
  'Slept badly', 'Slept well', 'Tired', 'Stressed', 'Anxious', 'Angry', 'Frustrated', 'Bored', 'Confident', 'Overconfident',
  'Rushed', 'Distracted', 'Money worries', 'Argument / conflict', 'Exercised', 'Caffeine', 'Alcohol last night',
  'Big news day', 'Before the session', 'During the session', 'After a loss', 'After a win', 'Tilt', 'End of day',
];

export type NotebookEntry = { entry_date: string; mood: number; tags: string[] | null; body: string };
export type DayTrade = { trade_date: string; pnl: number | string; ruleBreak: boolean };

/** Smallest number of days in a group before a comparison is worth reading. */
export const MIN_DAYS = 3;

type Day = { day: string; mood: number; tags: Set<string>; pnl: number; trades: number; ruleBreaks: number };

/** Days that have BOTH notebook entries and trades. The day's mood is the average of its entries. */
export function notebookDays(entries: NotebookEntry[], trades: DayTrade[]): Day[] {
  const byDay = new Map<string, { moods: number[]; tags: Set<string> }>();
  for (const e of entries) {
    const d = byDay.get(e.entry_date) ?? { moods: [], tags: new Set<string>() };
    if (e.mood >= 1 && e.mood <= 5) d.moods.push(e.mood);
    (e.tags ?? []).forEach(t => t.trim() && d.tags.add(t.trim()));
    byDay.set(e.entry_date, d);
  }
  const tradeDays = new Map<string, { pnl: number; trades: number; ruleBreaks: number }>();
  for (const t of trades) {
    const d = tradeDays.get(t.trade_date) ?? { pnl: 0, trades: 0, ruleBreaks: 0 };
    d.pnl += Number(t.pnl); d.trades += 1; if (t.ruleBreak) d.ruleBreaks += 1;
    tradeDays.set(t.trade_date, d);
  }
  const out: Day[] = [];
  for (const [day, n] of byDay) {
    const td = tradeDays.get(day);
    if (!td || !n.moods.length) continue;
    out.push({ day, mood: n.moods.reduce((s, x) => s + x, 0) / n.moods.length, tags: n.tags, ...td });
  }
  return out.sort((a, b) => a.day.localeCompare(b.day));
}

export type MoodRow = {
  label: string; days: number; avgDayPnl: number; avgTrades: number; ruleBreakRate: number; // 0-100, share of trades that broke a rule
  greenDays: number;
};

function summarize(label: string, days: Day[]): MoodRow {
  const n = days.length;
  const trades = days.reduce((s, d) => s + d.trades, 0);
  return {
    label, days: n,
    avgDayPnl: n ? days.reduce((s, d) => s + d.pnl, 0) / n : 0,
    avgTrades: n ? trades / n : 0,
    ruleBreakRate: trades ? (days.reduce((s, d) => s + d.ruleBreaks, 0) / trades) * 100 : 0,
    greenDays: days.filter(d => d.pnl > 0).length,
  };
}

/** Trading days grouped by how you felt (the day's average mood, rounded). */
export function byMood(days: Day[]): MoodRow[] {
  return MOODS.map(m => summarize(`${m.face} ${m.label}`, days.filter(d => Math.round(d.mood) === m.value))).filter(r => r.days > 0);
}

export type TagRow = MoodRow & { vsOthers: number }; // avg day P&L with the tag minus avg day P&L without it

/** Every tag you used on a trading day, with how those days went compared with days without that tag. Worst first. */
export function byTag(days: Day[]): TagRow[] {
  const tags = new Set<string>();
  days.forEach(d => d.tags.forEach(t => tags.add(t)));
  const rows: TagRow[] = [];
  for (const tag of tags) {
    const withTag = days.filter(d => d.tags.has(tag));
    const without = days.filter(d => !d.tags.has(tag));
    const w = summarize(tag, withTag);
    const o = summarize('', without);
    rows.push({ ...w, vsOthers: without.length ? w.avgDayPnl - o.avgDayPnl : 0 });
  }
  return rows.sort((a, b) => a.avgDayPnl - b.avgDayPnl);
}
