// Session journal: the daily pre-session check-in, the post-session review and the weekly review,
// modelled on the "The Trader I Am Becoming" paper journal. Pure types and maths only, so they are easy to test.

export type Decision = 'no_trade' | 'observe' | 'ready';
export const DECISIONS: { value: Decision; label: string; hint: string }[] = [
  { value: 'no_trade', label: 'NO TRADE', hint: 'Unwell, impaired, overwhelmed' },
  { value: 'observe', label: 'OBSERVE ONLY', hint: 'Unsure, distracted, unsettled' },
  { value: 'ready', label: 'READY TO TRADE', hint: 'Clear, steady, patient' },
];
export const decisionLabel = (d: Decision | null | undefined) => DECISIONS.find(x => x.value === d)?.label ?? 'Not done';

export const BODY_FLAGS = ['Headache', 'Pain / tension', 'Fatigue', 'Unwell / other'];
export const EMOTIONAL_STATES = ['Calm', 'Focused', 'Confident', 'Patient', 'Anxious', 'Frustrated', 'Angry', 'Overwhelmed', 'Unusually excited', 'Bored', 'Low / sad', 'Impatient'];

/** The four questions before trading. Each is phrased so that "Yes" is the healthy answer. */
export const PRE_QUESTIONS = [
  { key: 'q_calm', text: 'Am I calm enough to follow a plan?', hint: 'Or am I anxious, angry, overwhelmed or unusually excited?' },
  { key: 'q_valid_setup', text: 'Am I trading because I see a valid setup?', hint: 'Not because I need money, action or a win today.' },
  { key: 'q_accept_loss', text: 'If my first trade loses, can I accept it and stop?', hint: 'Without trying to win it back.' },
  { key: 'q_patient', text: 'Can I wait patiently?', hint: 'Or am I likely to chase a move because I fear missing out?' },
] as const;
export type QuestionKey = typeof PRE_QUESTIONS[number]['key'];

export type SessionJournal = {
  id?: string; user_id?: string; journal_date: string; market: string;
  feelings: string; body_flags: string[]; clarity: number | null; energy: number | null; emotional_state: string; on_mind: string;
  q_calm: boolean | null; q_valid_setup: boolean | null; q_accept_loss: boolean | null; q_patient: boolean | null;
  scenario_answer: string; decision: Decision | null; decision_why: string; overrode_advice: boolean;
  plan_setup: string; plan_entry: string; plan_stop: string; plan_target: string; plan_risk: string;
  plan_max_loss: number | null; plan_max_trades: number | null; size_ok: boolean | null;
  post_result: number | null; post_followed_plan: boolean | null; post_did_well: string; post_change: string; post_lesson: string;
  post_completed_at: string | null; created_at?: string; updated_at?: string;
  // Tilt Risk Score checklist (added Dec 2026)
  sleep_poor: boolean | null; money_pressure: boolean | null; upset_today: boolean | null;
  last_session_red: boolean | null; risk_score: number | null;
};

export const emptyJournal = (day: string): SessionJournal => ({
  journal_date: day, market: '', feelings: '', body_flags: [], clarity: null, energy: null, emotional_state: '', on_mind: '',
  q_calm: null, q_valid_setup: null, q_accept_loss: null, q_patient: null, scenario_answer: '', decision: null, decision_why: '',
  overrode_advice: false, plan_setup: '', plan_entry: '', plan_stop: '', plan_target: '', plan_risk: '', plan_max_loss: null,
  plan_max_trades: null, size_ok: null, post_result: null, post_followed_plan: null, post_did_well: '', post_change: '',
  post_lesson: '', post_completed_at: null,
  sleep_poor: null, money_pressure: null, upset_today: null, last_session_red: null, risk_score: null,
});

export type WeeklyReview = {
  id?: string; user_id?: string; week_start: string;
  common_state: string; physical_signs: string; overtrade_tempt: string; stayed_patient: string;
  proud_decision: string; struggled_rule: string; practise_behaviour: string; reminder: string;
  created_at?: string; updated_at?: string;
};
export const emptyWeekly = (weekStartDay: string): WeeklyReview => ({
  week_start: weekStartDay, common_state: '', physical_signs: '', overtrade_tempt: '', stayed_patient: '',
  proud_decision: '', struggled_rule: '', practise_behaviour: '', reminder: '',
});

// ---- Tilt Risk Score -------------------------------------------------------------
// 0-100, higher = riskier. 0-39 READY, 40-69 OBSERVE ONLY, 70+ NO TRADE.
// Your personal rule from the paper journal also stands: any body warning means NO TRADE whatever the score.
export const RISK_OBSERVE = 40;
export const RISK_NO_TRADE = 70;

/** States that make impulsive trading more likely. Calm, Focused, Confident and Patient score 0. */
export const RISKY_STATES = ['Anxious', 'Frustrated', 'Angry', 'Overwhelmed', 'Unusually excited', 'Bored', 'Low / sad', 'Impatient'];

/** The three extra checklist items. "Yes" adds risk. */
export const RISK_CHECKS = [
  { key: 'sleep_poor', text: 'I slept badly or less than 6 hours', points: 6 },
  { key: 'money_pressure', text: 'I feel money pressure (bills, rent, I need a win today)', points: 6 },
  { key: 'upset_today', text: 'Something upsetting happened today (argument, bad news, stress)', points: 5 },
] as const;
export type RiskCheckKey = typeof RISK_CHECKS[number]['key'];

export type RiskItem = { label: string; points: number; max: number };
export type RiskResult = { score: number; items: RiskItem[]; complete: boolean; band: Decision };

export const riskBand = (score: number): Decision => score >= RISK_NO_TRADE ? 'no_trade' : score >= RISK_OBSERVE ? 'observe' : 'ready';

/**
 * Scores the check-in. `lastSessionRed` is filled in by the app from your trades (your last trading day before this one).
 * Unanswered items count 0, and `complete` is false until everything is answered.
 */
export function riskScore(j: SessionJournal, lastSessionRed: boolean): RiskResult {
  const items: RiskItem[] = [];
  const add = (label: string, points: number, max: number) => items.push({ label, points: Math.round(points * 10) / 10, max });
  add(j.clarity == null ? 'Mind clarity (not answered)' : `Mind clarity ${j.clarity}/10`, j.clarity == null ? 0 : (10 - j.clarity) * 1.2, 12);
  add(j.energy == null ? 'Energy (not answered)' : `Energy ${j.energy}/10`, j.energy == null ? 0 : (10 - j.energy), 10);
  add(j.body_flags.length ? `Body: ${j.body_flags.join(', ')}` : 'Body warnings: none', Math.min(15, j.body_flags.length * 8), 15);
  add(j.emotional_state ? `Feeling ${j.emotional_state.toLowerCase()}` : 'Emotional state (not picked)', RISKY_STATES.includes(j.emotional_state) ? 10 : 0, 10);
  PRE_QUESTIONS.forEach(q => add(j[q.key] === false ? `No: ${q.text}` : q.text, j[q.key] === false ? 7 : 0, 7));
  RISK_CHECKS.forEach(c => add(c.text, j[c.key] ? c.points : 0, c.points));
  add('Your last session was red', lastSessionRed ? 8 : 0, 8);
  const score = Math.min(100, Math.round(items.reduce((s, i) => s + i.points, 0)));
  const complete = j.clarity != null && j.energy != null && PRE_QUESTIONS.every(q => j[q.key] !== null) && RISK_CHECKS.every(c => j[c.key] !== null);
  return { score, items, complete, band: riskBand(score) };
}

/** What the score (and your body rule) points to, once the checklist is complete. */
export function recommendDecision(j: SessionJournal, lastSessionRed = false): { decision: Decision; reasons: string[]; score: number } | null {
  const r = riskScore(j, lastSessionRed);
  if (!r.complete) return null;
  const top = r.items.filter(i => i.points > 0).sort((a, b) => b.points - a.points).slice(0, 4).map(i => `+${i.points} ${i.label}`);
  if (j.body_flags.length) return { decision: 'no_trade', score: r.score, reasons: [`You ticked: ${j.body_flags.join(', ')}. Your rule: rest, do not trade (whatever the score).`, ...top] };
  if (r.band === 'no_trade') return { decision: 'no_trade', score: r.score, reasons: [`Tilt Risk Score ${r.score}/100 is ${RISK_NO_TRADE} or more: you are not in a state to trade.`, ...top] };
  if (r.band === 'observe') return { decision: 'observe', score: r.score, reasons: [`Tilt Risk Score ${r.score}/100 is between ${RISK_OBSERVE} and ${RISK_NO_TRADE - 1}: watch, do not trade.`, ...top] };
  return { decision: 'ready', score: r.score, reasons: [`Tilt Risk Score ${r.score}/100. Ready does not mean you must trade: no setup is a setup.`, ...top] };
}

const rank: Record<Decision, number> = { no_trade: 0, observe: 1, ready: 2 };
/** True when the chosen decision is LESS careful than what the answers point to. */
export const isOverride = (chosen: Decision | null, advised: Decision | undefined) => !!chosen && !!advised && rank[chosen] > rank[advised];

/** Monday of the week that `day` (YYYY-MM-DD) falls in. */
export function weekStart(day: string): string {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export type JTrade = { trade_date: string; pnl: number | string; ruleBreak: boolean };
export type ReportRow = { label: string; days: number; avgDayPnl: number; avgTrades: number; ruleBreakRate: number; greenDays: number };

type TDay = { pnl: number; trades: number; ruleBreaks: number };
function tradeDays(trades: JTrade[]): Map<string, TDay> {
  const m = new Map<string, TDay>();
  for (const t of trades) {
    const d = m.get(t.trade_date) ?? { pnl: 0, trades: 0, ruleBreaks: 0 };
    d.pnl += Number(t.pnl); d.trades += 1; if (t.ruleBreak) d.ruleBreaks += 1;
    m.set(t.trade_date, d);
  }
  return m;
}
function row(label: string, days: TDay[]): ReportRow {
  const n = days.length, trades = days.reduce((s, d) => s + d.trades, 0);
  return {
    label, days: n, avgDayPnl: n ? days.reduce((s, d) => s + d.pnl, 0) / n : 0, avgTrades: n ? trades / n : 0,
    ruleBreakRate: trades ? days.reduce((s, d) => s + d.ruleBreaks, 0) / trades * 100 : 0, greenDays: days.filter(d => d.pnl > 0).length,
  };
}

/** Trading days grouped by what the morning check-in said. Only days with at least one trade count. */
export function readinessReport(journals: SessionJournal[], trades: JTrade[], today: string): ReportRow[] {
  const td = tradeDays(trades.filter(t => t.trade_date !== today));
  const byDay = new Map(journals.map(j => [j.journal_date, j]));
  const groups: [string, (j: SessionJournal | undefined) => boolean][] = [
    ['Said READY', j => j?.decision === 'ready'],
    ['Said OBSERVE ONLY, traded anyway', j => j?.decision === 'observe'],
    ['Said NO TRADE, traded anyway', j => j?.decision === 'no_trade'],
    ['Skipped the pre-session check', j => !j?.decision],
    [`Score 0–${RISK_OBSERVE - 1} (ready)`, j => j?.risk_score != null && j.risk_score < RISK_OBSERVE],
    [`Score ${RISK_OBSERVE}–${RISK_NO_TRADE - 1}, traded anyway`, j => j?.risk_score != null && j.risk_score >= RISK_OBSERVE && j.risk_score < RISK_NO_TRADE],
    [`Score ${RISK_NO_TRADE}+, traded anyway`, j => j?.risk_score != null && j.risk_score >= RISK_NO_TRADE],
    ['Clarity 0–4', j => j?.clarity != null && j.clarity <= 4],
    ['Clarity 5–7', j => j?.clarity != null && j.clarity >= 5 && j.clarity <= 7],
    ['Clarity 8–10', j => j?.clarity != null && j.clarity >= 8],
    ['Body warning ticked', j => !!j?.body_flags.length],
    ['Overrode the advice', j => !!j?.overrode_advice],
    ['Followed my plan (post-session: Yes)', j => j?.post_followed_plan === true],
    ['Did not follow my plan (post-session: No)', j => j?.post_followed_plan === false],
  ];
  return groups.map(([label, test]) => row(label, [...td].filter(([day]) => test(byDay.get(day))).map(([, d]) => d))).filter(r => r.days > 0);
}

export type WeekStats = {
  trades: number; pnl: number; greenDays: number; redDays: number; tradingDays: number; ruleBreaks: number;
  checkIns: number; noTradeDays: number; observeDays: number; readyDays: number; overrides: number; postDone: number;
  commonState: string | null; bodyFlags: number;
};
export function weekStats(start: string, journals: SessionJournal[], trades: JTrade[]): WeekStats {
  const end = addDays(start, 6);
  const inWeek = (d: string) => d >= start && d <= end;
  const td = tradeDays(trades.filter(t => inWeek(t.trade_date)));
  const js = journals.filter(j => inWeek(j.journal_date));
  const states = new Map<string, number>();
  js.forEach(j => j.emotional_state && states.set(j.emotional_state, (states.get(j.emotional_state) ?? 0) + 1));
  const common = [...states].sort((a, b) => b[1] - a[1])[0];
  const days = [...td.values()];
  return {
    trades: days.reduce((s, d) => s + d.trades, 0), pnl: Math.round(days.reduce((s, d) => s + d.pnl, 0) * 100) / 100,
    greenDays: days.filter(d => d.pnl > 0).length, redDays: days.filter(d => d.pnl < 0).length, tradingDays: days.length,
    ruleBreaks: days.reduce((s, d) => s + d.ruleBreaks, 0),
    checkIns: js.filter(j => j.decision).length, noTradeDays: js.filter(j => j.decision === 'no_trade').length,
    observeDays: js.filter(j => j.decision === 'observe').length, readyDays: js.filter(j => j.decision === 'ready').length,
    overrides: js.filter(j => j.overrode_advice).length, postDone: js.filter(j => j.post_completed_at).length,
    commonState: common ? common[0] : null, bodyFlags: js.filter(j => j.body_flags.length).length,
  };
}
