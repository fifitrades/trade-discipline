'use client';

import { ChangeEvent, FormEvent, Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { PerformanceCharts } from './charts';
import { emptyJournal, readinessReport, SessionJournal, weekStart as weekStartOf, weekStats, WeeklyReview } from './journal';
import { ArchiveDay, DecisionPill, JournalArchive, JournalTab, ReportTable, SessionJournalView, WeeklyReviewView } from './journal-views';
import { ImportedTrade, parseTradeReport, splitDuplicates } from './importer';
import { bookedDate, bookedTime, exitProblem, holdLabel } from './trades';
import { chunkWeeks, weekSummary } from './calendar';
import { dayStartBalance as computeDayStart, goalReached, goalTarget, runningPeak } from './goal';
import { byMood, byTag, MIN_DAYS, moodInfo, MOODS, MoodRow, notebookDays, PRESET_TAGS, T'use client';

import { ChangeEvent, FormEvent, Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { PerformanceCharts } from './charts';
import { emptyJournal, readinessReport, SessionJournal, weekStart as weekStartOf, weekStats, WeeklyReview } from './journal';
import { ArchiveDay, DecisionPill, ScorePill, JournalArchive, JournalTab, ReportTable, SessionJournalView, WeeklyReviewView } from './journal-views';
import { ImportedTrade, parseTradeReport, splitDuplicates } from './importer';
import { bookedDate, bookedTime, exitProblem, holdLabel } from './trades';
import { chunkWeeks, weekSummary } from './calendar';
import { dayStartBalance as computeDayStart, goalReached, goalTarget, runningPeak } from './goal';
import { byMood, byTag, MIN_DAYS, moodInfo, MOODS, MoodRow, notebookDays, PRESET_TAGS, TagRow } from './notebook';
import { brokenLimitDays, DayPath, DayResult, GiveBack, greenGiveBacks, tradesWhileGreen, phraseMatches, STOP_PHRASE, worstDays } from './tilt';
import { afterGreenVsRed, byHoldTime, byHour, byTradeNumber, formatMinutes, holdWinnersVsLosers, Bucket, DayGroup, HoldSummary, MIN_SAMPLE } from './patterns';

type Trade = {
  id: string; user_id: string; trade_date: string; trade_time?: string | null; exit_date?: string | null; exit_time?: string | null; symbol: string; direction: 'Long' | 'Short';
  pnl: number; setup_valid: boolean; confirmation_waited: boolean; emotion: string; notes: string;
  contracts?: number | null; size_rule_broken?: boolean | null;
  reviewed?: boolean | null;   // false for imported trades you have not gone through yet
  broke_lock?: string | null; // set when the trade was logged while the session said STOP or WAIT
  created_at: string;
};
type GoalMode = 'none' | 'amount' | 'percent';
type Profile = { id: string; daily_loss_limit: number; max_trades: number; current_equity?: number; base_contracts?: number; goal_mode?: GoalMode; goal_value?: number; fresh_start_date?: string | null };
type CashMovement = { id: string; user_id: string; movement_date: string; movement_type: 'deposit' | 'withdrawal'; amount: number; notes: string; after_loss_day?: boolean | null; created_at: string };

// Capital-protection rules. Change these numbers to tune the guard.
const MAX_CONSECUTIVE_LOSSES = 2;   // stop for the day after this many losses in a row
const COOLDOWN_MINUTES = 30;        // mandatory pause after every losing trade
const GIVE_BACK_FRACTION = 0.5;     // stop if you give back this share of the day's peak profit
const COMPOUND_PERCENT = 30;        // percent offered as the starting suggestion when someone picks compounding
const MAX_TRADES_ALLOWED = 3;       // the daily trade cap can be set from 1 to this number
type NotebookRow = { id: string; user_id: string; entry_date: string; entry_time: string | null; mood: number; tags: string[] | null; body: string; created_at: string };
const emptyEntry = (day = todayLocal()) => ({ entry_date: day, entry_time: nowTime(), mood: 3, tags: [] as string[], custom: '', body: '' });
const STOP_RESHOW_MINUTES = 10;    // the STOP screen comes back this long after you close it
type ViewKey = 'home' | 'daily' | 'weekly' | 'archive' | 'tilt' | 'risk' | 'journal' | 'analysis' | 'patterns' | 'overview' | 'capital' | 'cash';
// The sidebar menu. 'group' starts a new heading. Today's plan only shows when a daily goal is set.
const VIEWS: { key: ViewKey; icon: string; label: string; group?: string }[] = [
  { key: 'home', icon: '◈', label: 'Dashboard', group: 'TODAY' },
  { key: 'daily', icon: '✎', label: 'Daily journal', group: 'JOURNAL' },
  { key: 'weekly', icon: '◫', label: 'Weekly review' },
  { key: 'archive', icon: '☰', label: 'Journal archive' },
  { key: 'tilt', icon: '!', label: 'Days to remember', group: 'MINDSET' },
  { key: 'journal', icon: '▤', label: 'Trade history', group: 'REVIEW' },
  { key: 'analysis', icon: '⌁', label: 'Behavior analysis' },
  { key: 'patterns', icon: '◔', label: 'Pattern reports' },
  { key: 'overview', icon: '▦', label: 'Overview stats' },
  { key: 'risk', icon: '⛨', label: 'Risk guardrails', group: 'ACCOUNT' },
  { key: 'capital', icon: '$', label: 'Capital & cash flow' },
  { key: 'cash', icon: '⇄', label: 'Deposits & withdrawals' },
];
type CompoundingDay = { id: string; user_id: string; trading_date: string; starting_balance: number; target_percent: number; closing_balance: number | null };

// Lot sizes show up to 2 decimals and drop trailing zeros (0.80 -> 0.8, 1.00 -> 1).
const lots = (n: number) => String(Number(Number(n).toFixed(2)));
const SIZE_TOLERANCE = 0.0001;
const money = (n: number) => new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 2 }).format(n);
const nowTime = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const longDate = (s: string) => new Date(`${s}T12:00:00`).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const dateLabel = (s: string) => new Date(`${s}T12:00:00`).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
// Chronological order within a day: by trade time first, then by when it was logged.
const byTradeOrder = (a: Trade, b: Trade) => (a.trade_time ?? '').localeCompare(b.trade_time ?? '') || a.created_at.localeCompare(b.created_at);
// When a trade happened, as a Date (falls back to the time it was logged).
const tradeMoment = (t: Trade) => (t.trade_time ? new Date(`${t.trade_date}T${t.trade_time.slice(0, 5)}:00`) : new Date(t.created_at));

// Supabase returns at most 1,000 rows per request, so read in pages until everything is loaded.
type DbError = { message: string } | null;
async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: DbError }>): Promise<{ data: T[]; error: DbError }> {
  const SIZE = 1000;
  const all: T[] = [];
  for (let from = 0; ; from += SIZE) {
    const { data, error } = await page(from, from + SIZE - 1);
    if (error) return { data: all, error };
    all.push(...((data ?? []) as T[]));
    if (!data || data.length < SIZE) return { data: all, error: null };
  }
}

// Columns added by later database updates. If the update has not been run yet, a write is retried without them
// so saving still works, and the app reminds you to run the update.
const OPTIONAL_COLUMNS = ['broke_lock', 'reviewed', 'risk_score', 'last_session_red', 'sleep_poor', 'money_pressure', 'upset_today'];
async function writeWithFallback<R extends { error: DbError }>(row: Record<string, unknown>, write: (r: Record<string, unknown>) => PromiseLike<R>): Promise<R & { droppedColumn?: string }> {
  let current = row;
  let res = await write(current);
  let dropped: string | undefined;
  for (let i = 0; i < OPTIONAL_COLUMNS.length && res.error; i++) {
    const msg = res.error.message;
    const col = OPTIONAL_COLUMNS.find(c => c in current && msg.includes(c));
    if (!col) break;
    const rest = { ...current };
    delete rest[col];
    current = rest; dropped = col;
    res = await write(current);
  }
  return { ...res, droppedColumn: dropped };
}

export default function Home() {
  const [supabase, setSupabase] = useState<SupabaseClient | null>(null);
  const [configured, setConfigured] = useState(true);
  const [sessionUser, setSessionUser] = useState<{ id: string; email?: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [authMode, setAuthMode] = useState<'signin' | 'signup' | 'reset'>('signin');
  const [recovering, setRecovering] = useState(false); // true after clicking the link in a password-reset email
  const [newPassword, setNewPassword] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authMessage, setAuthMessage] = useState('');
  const [allTrades, setTrades] = useState<Trade[]>([]);        // every trade ever logged
  const [allCash, setCashMovements] = useState<CashMovement[]>([]);
  const [compoundingDay, setCompoundingDay] = useState<CompoundingDay | null>(null);
  const [plannedRisk, setPlannedRisk] = useState('10');
  const [plannedLeverage, setPlannedLeverage] = useState('');
  const [calendarMonth, setCalendarMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [selectedDay, setSelectedDay] = useState(todayLocal());
  const [cashEditingId, setCashEditingId] = useState<string | null>(null);
  const [cashForm, setCashForm] = useState({ movement_date: todayLocal(), movement_type: 'deposit' as 'deposit' | 'withdrawal', amount: '', notes: '' });
  const [profile, setProfile] = useState<Profile | null>(null);
  // Fresh start: from this date the app counts trades and deposits again from zero. Nothing is deleted;
  // older days stay in the Journal archive, and your worst days still power the STOP-screen reminders.
  const seasonStart = profile?.fresh_start_date ?? null;
  const trades = useMemo(() => seasonStart ? allTrades.filter(t => t.trade_date >= seasonStart) : allTrades, [allTrades, seasonStart]);
  const cashMovements = useMemo(() => seasonStart ? allCash.filter(m => m.movement_date >= seasonStart) : allCash, [allCash, seasonStart]);
  const [sessionJournals, setSessionJournals] = useState<SessionJournal[]>([]);
  const [weeklyReviews, setWeeklyReviews] = useState<WeeklyReview[]>([]);
  const [journalDate, setJournalDate] = useState(todayLocal());
  const [journalTab, setJournalTab] = useState<JournalTab>('pre');
  const [reviewWeek, setReviewWeek] = useState(() => weekStartOf(todayLocal()));
  const [freshDate, setFreshDate] = useState(todayLocal());
  const [openingBalance, setOpeningBalance] = useState('');
  const [dailyLimit, setDailyLimit] = useState('300');
  const [maxTrades, setMaxTrades] = useState('2');
  const [baseContracts, setBaseContracts] = useState('1');
  const [goalMode, setGoalMode] = useState<GoalMode>('none');
  const [goalValue, setGoalValue] = useState('');
  const [depositAck, setDepositAck] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [dayPopup, setDayPopup] = useState<string | null>(null);
  const [importPreview, setImportPreview] = useState<{ fileName: string; fresh: ImportedTrade[]; duplicates: number; skipped: number; problems: string[] } | null>(null);
  const [editingTradeId, setEditingTradeId] = useState<string | null>(null);
  const [entries, setEntries] = useState<NotebookRow[]>([]);
  const [nbForm, setNbForm] = useState(() => emptyEntry());
  const [nbEditingId, setNbEditingId] = useState<string | null>(null);
  const [nbShowAll, setNbShowAll] = useState(false);
  const [stopClosedAt, setStopClosedAt] = useState<number | null>(null);
  const [targetClosedAt, setTargetClosedAt] = useState<number | null>(null);
  const [greenClosedFor, setGreenClosedFor] = useState<string | null>(null); // id of the winning trade whose pop-up was closed
  const [selfStoppedDay, setSelfStoppedDay] = useState<string | null>(null);  // the day you pressed "Lock in my green day"
  const [waitClosedFor, setWaitClosedFor] = useState<string | null>(null); // id of the loss whose cooldown screen was closed
  const [phrase, setPhrase] = useState('');
  const [view, setViewState] = useState<ViewKey>('home');
  const [filter, setFilter] = useState<'all' | 'compliant' | 'rulebreak' | 'review'>('all');
  const [form, setForm] = useState(() => ({ trade_date: todayLocal(), trade_time: nowTime(), symbol: 'XAUUSD', direction: 'Long' as 'Long' | 'Short', contracts: '', exit_date: '', exit_time: '', pnl: '', setup_valid: true, confirmation_waited: true, emotion: 'Calm', notes: '' }));

  // The open page is kept in the address (#notebook, #journal ...) so refresh and the back button work.
  useEffect(() => {
    const read = () => { const h = window.location.hash.slice(1); setViewState(VIEWS.some(v => v.key === h) ? (h as ViewKey) : 'home'); };
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);
  // On phones the menu is a sideways-scrolling row: keep the open page's button in view.
  useEffect(() => { document.querySelector('.side-nav .nav-item.active')?.scrollIntoView({ block: 'nearest', inline: 'center' }); }, [view]);
  const setView = (v: ViewKey) => {
    setViewState(v);
    if (window.location.hash.slice(1) !== v) window.history.pushState(null, '', v === 'home' ? window.location.pathname : `#${v}`);
    window.scrollTo({ top: 0 });
  };

  // "Lock in my green day" is remembered on this device until the day is over.
  useEffect(() => { try { setSelfStoppedDay(localStorage.getItem('td-self-stop')); } catch { /* storage unavailable */ } }, []);
  const lockInGreenDay = () => {
    const day = todayLocal();
    setSelfStoppedDay(day); setTargetClosedAt(null);
    try { localStorage.setItem('td-self-stop', day); } catch { /* storage unavailable */ }
  };

  // Ticks every 20 seconds so the cooldown countdown stays current.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 20000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) { setConfigured(false); setLoading(false); return; }
    // A password-reset link lands here with "type=recovery" in the address.
    if (window.location.hash.includes('type=recovery')) setRecovering(true);
    const client = createClient(url, key);
    setSupabase(client);
    client.auth.getSession().then(({ data }) => {
      const user = data.session?.user;
      setSessionUser(user ? { id: user.id, email: user.email } : null);
      setLoading(false);
    });
    const { data: listener } = client.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') setRecovering(true);
      const user = session?.user;
      setSessionUser(user ? { id: user.id, email: user.email } : null);
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  const loadData = useCallback(async () => {
    if (!supabase || !sessionUser) return;
    setLoading(true);
    const [tradeRes, profileRes, cashRes, notesRes, journalRes, weeklyRes] = await Promise.all([
      fetchAll<Trade>((from, to) => supabase.from('trades').select('*').order('trade_date', { ascending: false }).order('created_at', { ascending: false }).order('id').range(from, to)),
      supabase.from('profiles').select('*').eq('id', sessionUser.id).maybeSingle(),
      fetchAll<CashMovement>((from, to) => supabase.from('cash_movements').select('*').order('movement_date', { ascending: false }).order('created_at', { ascending: false }).order('id').range(from, to)),
      fetchAll<NotebookRow>((from, to) => supabase.from('journal_entries').select('*').order('entry_date', { ascending: false }).order('entry_time', { ascending: false }).order('id').range(from, to)),
      fetchAll<SessionJournal>((from, to) => supabase.from('session_journals').select('*').order('journal_date', { ascending: false }).range(from, to)),
      fetchAll<WeeklyReview>((from, to) => supabase.from('weekly_reviews').select('*').order('week_start', { ascending: false }).range(from, to)),
    ]);
    if (journalRes.error || weeklyRes.error) setStatus('The Daily journal needs the latest database update (run supabase/migration-session-journal.sql in Supabase).');
    else { setSessionJournals(journalRes.data.map(j => ({ ...emptyJournal(j.journal_date), ...j, body_flags: j.body_flags ?? [] }))); setWeeklyReviews(weeklyRes.data); }
    // The notebook needs the newer database table. If it is missing, the rest of the app still works.
    if (notesRes.error) setStatus(`The notebook needs the latest database update (run supabase/migration-notebook-tilt.sql in Supabase): ${notesRes.error.message}`);
    else setEntries((notesRes.data ?? []) as NotebookRow[]);
    if (tradeRes.error) setStatus(`Could not load trades: ${tradeRes.error.message}`);
    else setTrades((tradeRes.data ?? []) as Trade[]);
    if (cashRes.error) setStatus(`Could not load deposits/withdrawals: ${cashRes.error.message}`);
    else setCashMovements((cashRes.data ?? []) as CashMovement[]);
    if (profileRes.data) {
      const p = profileRes.data as Profile;
      setProfile(p); setDailyLimit(String(p.daily_loss_limit)); setMaxTrades(String(p.max_trades)); setBaseContracts(String(p.base_contracts ?? 1)); setGoalMode((p.goal_mode ?? 'none') as GoalMode); setGoalValue(p.goal_value ? String(p.goal_value) : '');
    } else {
      const inserted = await supabase.from('profiles').upsert({ id: sessionUser.id, daily_loss_limit: 300, max_trades: 2, current_equity: 0 }).select().maybeSingle();
      if (inserted.data) { setProfile(inserted.data as Profile);  }
    }
    // Each day starts from the equity the app calculates: deposits minus withdrawals plus the results of all trades booked before today.
    // The starting balance is locked once the day's row exists, so trading during the day never moves today's target.
    const day = todayLocal();
    const contributed = ((cashRes.data ?? []) as CashMovement[]).reduce((s, m) => s + (m.movement_type === 'deposit' ? 1 : -1) * Number(m.amount), 0);
    const pnlBeforeToday = ((tradeRes.data ?? []) as Trade[]).filter(t => (t.exit_date ?? t.trade_date) < day).reduce((sum, t) => sum + Number(t.pnl), 0);
    const equityNow = Math.max(0, contributed + pnlBeforeToday);
    const savedProfile = profileRes.data as Profile | null;
    const profileGoalPercent = savedProfile?.goal_mode === 'percent' && Number(savedProfile.goal_value) > 0 ? Number(savedProfile.goal_value) : COMPOUND_PERCENT;
    const existingDay = await supabase.from('compounding_days').select('*').eq('user_id', sessionUser.id).eq('trading_date', day).maybeSingle();
    if (existingDay.error) setStatus(`Compounding tracker needs its database migration: ${existingDay.error.message}`);
    else if (existingDay.data) setCompoundingDay(existingDay.data as CompoundingDay);
    else if (equityNow > 0) {
      const created = await supabase.from('compounding_days').insert({ user_id: sessionUser.id, trading_date: day, starting_balance: equityNow, target_percent: profileGoalPercent }).select().single();
      if (created.data) setCompoundingDay(created.data as CompoundingDay);
      else {
        // A parallel load may have created today's row first; read it back.
        const again = await supabase.from('compounding_days').select('*').eq('user_id', sessionUser.id).eq('trading_date', day).maybeSingle();
        if (again.data) setCompoundingDay(again.data as CompoundingDay);
        else if (created.error) setStatus(`Compounding tracker needs its database migration: ${created.error.message}`);
      }
    } else setCompoundingDay(null);
    setLoading(false);
  }, [supabase, sessionUser]);

  useEffect(() => { void loadData(); }, [loadData]);

  // P&L is booked on the day you GOT OUT (the exit date), so a swing trade's loss lands on the day you took it.
  // A trade with no exit date is booked on its entry day, exactly as before.
  const bookedTrades = useMemo(() => trades.map(t => ({ ...t, trade_date: bookedDate(t), trade_time: bookedTime(t) })), [trades]);
  // All history (ignores the fresh start): used for reminders of past days and for the journal archive and insights.
  const allBookedTrades = useMemo(() => allTrades.map(t => ({ ...t, trade_date: bookedDate(t), trade_time: bookedTime(t) })), [allTrades]);
  const todayTrades = useMemo(() => bookedTrades.filter(t => t.trade_date === todayLocal()), [bookedTrades]);
  // The daily trade cap counts trades you ENTERED today.
  const todayEntryCount = trades.filter(t => t.trade_date === todayLocal()).length;
  const todayPnl = todayTrades.reduce((sum, t) => sum + Number(t.pnl), 0);
  // Today's journal: NO TRADE / OBSERVE ONLY locks the day; a READY plan can make today's limits stricter (never looser).
  const todayJournal = sessionJournals.find(j => j.journal_date === todayLocal()) ?? null;
  const preDone = !!todayJournal?.decision;
  const journalLock = todayJournal?.decision === 'no_trade' || todayJournal?.decision === 'observe';
  const planMaxLoss = todayJournal?.decision === 'ready' && todayJournal.plan_max_loss ? Number(todayJournal.plan_max_loss) : null;
  const planMaxTrades = todayJournal?.decision === 'ready' && todayJournal.plan_max_trades ? Number(todayJournal.plan_max_trades) : null;
  const baseLimit = Number(profile?.daily_loss_limit ?? dailyLimit ?? 300);
  const limit = planMaxLoss && planMaxLoss < Math.abs(baseLimit) ? planMaxLoss : baseLimit;
  const baseTradeCap = Math.min(MAX_TRADES_ALLOWED, Math.max(1, Number(profile?.max_trades ?? maxTrades ?? 2)));
  const tradeCap = planMaxTrades && planMaxTrades < baseTradeCap ? planMaxTrades : baseTradeCap;
  // Live balance: everything deposited minus withdrawn, plus every logged trade. Because this is computed
  // from the current lists, it recalculates the moment a trade (or deposit) is logged, edited or deleted.
  const contributedNow = cashMovements.reduce((s, m) => s + (m.movement_type === 'deposit' ? 1 : -1) * Number(m.amount), 0);
  const liveBalance = Math.max(0, contributedNow + trades.reduce((s, t) => s + Number(t.pnl), 0));
  // With no deposits recorded yet, fall back to the saved day snapshot (built from saved equity).
  const startBalance = contributedNow > 0 ? liveBalance : Number(compoundingDay?.starting_balance ?? 0);
  // Daily goal is chosen in the risk settings: none, a fixed amount, or a percent of the live balance (compounding).
  const activeGoalMode: GoalMode = profile?.goal_mode ?? 'none';
  const activeGoalValue = Math.max(0, Number(profile?.goal_value ?? 0));
  // The goal is locked to the balance you STARTED today with, so winning today does not raise today's target.
  // Tomorrow it is recalculated from your new balance.
  const dayStartBalance = computeDayStart(cashMovements, bookedTrades, todayLocal(), Number(compoundingDay?.starting_balance ?? 0));
  const dailyTarget = goalTarget(activeGoalMode, activeGoalValue, dayStartBalance);
  const dailyLossHit = todayPnl <= -Math.abs(limit);
  const tradeCountHit = todayEntryCount >= tradeCap;

  // ---- Capital-protection rules ------------------------------------------
  const todaySorted = useMemo(() => [...todayTrades].sort(byTradeOrder), [todayTrades]);
  const lastTodayTrade = todaySorted[todaySorted.length - 1];
  const lastLoss = lastTodayTrade && Number(lastTodayTrade.pnl) < 0 ? lastTodayTrade : null;
  const consecutiveLosses = (() => { let n = 0; for (let i = todaySorted.length - 1; i >= 0; i--) { if (Number(todaySorted[i].pnl) < 0) n++; else break; } return n; })();
  const lossStreakHit = consecutiveLosses >= MAX_CONSECUTIVE_LOSSES;
  // Cooldown after a losing trade, capped at the configured length in case a trade time was typed in wrong.
  // It starts at the later of the exit time and the moment you logged the loss, so a wrong or default time cannot skip it.
  const cooldownEndsAt = lastLoss ? Math.max(tradeMoment(lastLoss).getTime(), new Date(lastLoss.created_at).getTime()) + COOLDOWN_MINUTES * 60000 : 0;
  const cooldownMinutesLeft = cooldownEndsAt > now ? Math.min(COOLDOWN_MINUTES, Math.ceil((cooldownEndsAt - now) / 60000)) : 0;
  // Give-back limit: the best running P&L reached today versus where you are now.
  const dayPeak = runningPeak(todaySorted.map(t => Number(t.pnl)));
  // Once today's goal has been touched it stays reached for the rest of the day, even if a later trade takes P&L back below it.
  const targetReached = goalReached(dailyTarget, dayPeak);
  const targetProgress = targetReached ? 100 : dailyTarget > 0 ? Math.max(0, Math.min(100, todayPnl / dailyTarget * 100)) : 0;
  // The give-back rule only starts once the day has a meaningful peak: 10% of the goal, or 25% of the loss limit when there is no goal.
  const peakFloor = dailyTarget > 0 ? dailyTarget * 0.1 : Math.abs(limit) * 0.25;
  const giveBackHit = dayPeak >= Math.max(1, peakFloor) && todayPnl <= dayPeak * (1 - GIVE_BACK_FRACTION);
  const guardrailHit = dailyLossHit || tradeCountHit || lossStreakHit || giveBackHit || journalLock;
  const selfStopped = selfStoppedDay === todayLocal() && todayTrades.length > 0;
  const dayDone = targetReached || selfStopped; // target hit, or you chose to stop while green
  const sessionLocked = guardrailHit || dayDone;
  // Size can only go DOWN after a loss: never above half of normal size, and never above the trade that just lost.
  const normalSize = Math.max(0.01, Math.round((Number(profile?.base_contracts ?? baseContracts) || 1) * 100) / 100);
  const sizeAfterLoss = Math.max(0.01, Math.round(normalSize / 2 * 100) / 100);
  const lastSize = Number(lastTodayTrade?.contracts ?? 0);
  const allowedContracts = sessionLocked ? 0 : lastLoss ? Math.min(sizeAfterLoss, lastSize > 0 ? lastSize : sizeAfterLoss) : normalSize;
  const stopReasons = [
    todayJournal?.decision === 'no_trade' && 'You chose NO TRADE in this morning’s check-in',
    todayJournal?.decision === 'observe' && 'You chose OBSERVE ONLY in this morning’s check-in',
    dailyLossHit && `Daily loss limit reached (${money(Math.abs(limit))}${planMaxLoss ? ', today’s plan' : ''})`,
    tradeCountHit && `Trade cap reached (${tradeCap} trades${planMaxTrades && planMaxTrades < baseTradeCap ? ', today’s plan' : ''})`,
    lossStreakHit && `${consecutiveLosses} losses in a row`,
    giveBackHit && `You gave back ${Math.round(GIVE_BACK_FRACTION * 100)}% of today's peak profit (${money(dayPeak)} peak)`,
    targetReached && 'Daily target reached',
    !targetReached && selfStopped && 'You locked in a green day',
  ].filter(Boolean) as string[];
  // Single status for the banner at the top of the cockpit.
  const goState: 'stop' | 'done' | 'wait' | 'go' = guardrailHit ? 'stop' : dayDone ? 'done' : cooldownMinutesLeft > 0 ? 'wait' : 'go';
  const tradesLeft = Math.max(0, tradeCap - todayEntryCount);
  const lossRoom = Math.max(0, Math.abs(limit) + todayPnl); // how much more you can lose before the daily loss limit
  const formContracts = Number(form.contracts);
  const formOversized = Number.isFinite(formContracts) && formContracts > 0 && formContracts > allowedContracts + SIZE_TOLERANCE;
  // Depositing on a day that is currently red is the "top it up to keep going" pattern.
  // After a fresh start, the first deposit is your opening balance, not money added to chase a red day.
  const needsOpeningBalance = !!seasonStart && !cashMovements.some(m => m.movement_type === 'deposit');
  const isOpeningDeposit = needsOpeningBalance && cashForm.movement_type === 'deposit' && !cashEditingId && cashForm.movement_date >= (seasonStart ?? '');
  const redDayDeposit = !isOpeningDeposit && cashForm.movement_type === 'deposit' && cashForm.movement_date === todayLocal() && todayPnl < 0;
  const compliant = (t: Trade) => t.setup_valid && t.confirmation_waited && !t.size_rule_broken && !t.broke_lock;
  const wins = trades.filter(t => Number(t.pnl) > 0);
  const losses = trades.filter(t => Number(t.pnl) < 0);
  const totalPnl = trades.reduce((sum, t) => sum + Number(t.pnl), 0);
  const totalDeposited = cashMovements.filter(m => m.movement_type === 'deposit').reduce((sum, m) => sum + Number(m.amount), 0);
  const totalWithdrawn = cashMovements.filter(m => m.movement_type === 'withdrawal').reduce((sum, m) => sum + Number(m.amount), 0);
  const netContributions = totalDeposited - totalWithdrawn;
  // Overall equity as the app sees it: money put in, minus money taken out, plus every logged trade result.
  const overallEquity = netContributions + totalPnl;
  const depositsAfterLoss = cashMovements.filter(m => m.movement_type === 'deposit' && m.after_loss_day);
  const depositedAfterLoss = depositsAfterLoss.reduce((sum, m) => sum + Number(m.amount), 0);
  const depositsAfterLossCount = depositsAfterLoss.length;
  const equityValue = overallEquity;
  const netResultVsCapital = equityValue - netContributions;
  const monthKey = `${calendarMonth.getFullYear()}-${String(calendarMonth.getMonth() + 1).padStart(2, '0')}`;
  const monthTrades = bookedTrades.filter(t => t.trade_date.startsWith(monthKey));
  const monthPnl = monthTrades.reduce((sum, t) => sum + Number(t.pnl), 0);
  const selectedDayTrades = bookedTrades.filter(t => t.trade_date === selectedDay);
  const calendarCells = useMemo(() => { const year = calendarMonth.getFullYear(); const month = calendarMonth.getMonth(); const first = new Date(year, month, 1); const start = first.getDay(); const count = new Date(year, month + 1, 0).getDate(); return [...Array(start).fill(null), ...Array.from({ length: count }, (_, i) => `${year}-${String(month + 1).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`)]; }, [calendarMonth]);
  const calendarWeeks = useMemo(() => chunkWeeks(calendarCells), [calendarCells]);
  const dayPnl = (day: string) => bookedTrades.filter(t => t.trade_date === day).reduce((sum, t) => sum + Number(t.pnl), 0);
  const winDays = useMemo(() => {
    const days = new Map<string, number>();
    bookedTrades.forEach(t => days.set(t.trade_date, (days.get(t.trade_date) ?? 0) + Number(t.pnl)));
    return [...days.values()].filter(n => n > 0).length;
  }, [trades]);
  const redDays = useMemo(() => {
    const days = new Map<string, number>();
    bookedTrades.forEach(t => days.set(t.trade_date, (days.get(t.trade_date) ?? 0) + Number(t.pnl)));
    return [...days.values()].filter(n => n < 0).length;
  }, [trades]);
  // Imported trades you have not reviewed yet are kept out of the rule-following stats, so they cannot make them look better than they are.
  const needsReview = (t: Trade) => t.reviewed === false;
  const reviewedTrades = trades.filter(t => !needsReview(t));
  const unreviewedCount = trades.length - reviewedTrades.length;
  const ruleBreakTrades = reviewedTrades.filter(t => !compliant(t));
  const ruleBreakPnl = ruleBreakTrades.reduce((sum, t) => sum + Number(t.pnl), 0);
  const compliantTrades = reviewedTrades.filter(compliant);
  const compliantPnl = compliantTrades.reduce((sum, t) => sum + Number(t.pnl), 0);
  const avgWin = wins.length ? wins.reduce((s, t) => s + Number(t.pnl), 0) / wins.length : 0;
  const avgLoss = losses.length ? Math.abs(losses.reduce((s, t) => s + Number(t.pnl), 0) / losses.length) : 0;
  const hourReport = useMemo(() => byHour(trades), [trades]);
  const tradeNumberReport = useMemo(() => byTradeNumber(bookedTrades), [bookedTrades]);
  const holdReport = useMemo(() => byHoldTime(trades), [trades]);
  const holdCompare = useMemo(() => holdWinnersVsLosers(trades), [trades]);
  const dayAfterReport = useMemo(() => afterGreenVsRed(bookedTrades), [bookedTrades]);
  // ---- Tilt reminders ------------------------------------------------------
  const today = todayLocal();
  // Everything you wrote in the notebook on a day, worst mood first.
  const notesFor = (day: string) => entries.filter(e => e.entry_date === day && e.body.trim()).sort((a, b) => a.mood - b.mood || (a.entry_time ?? '').localeCompare(b.entry_time ?? '')).map(e => e.body.trim());
  // The days to remember: your worst losing days, plus any red day you wrote a note about. Today is left out.
  const rememberedDays = useMemo(() => {
    const worst = worstDays(allBookedTrades, 3, today);
    const noted = worstDays(allBookedTrades, 1000, today).filter(d => entries.some(e => e.entry_date === d.day && e.body.trim()));
    const all = new Map<string, DayResult>();
    [...worst, ...noted].forEach(d => all.set(d.day, d));
    return [...all.values()].sort((a, b) => a.pnl - b.pnl).slice(0, 4).map(d => ({ ...d, notes: notesFor(d.day) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allBookedTrades, entries, today]);
  const brokenDays = useMemo(() => brokenLimitDays(allBookedTrades.filter(t => t.trade_date < today), tradeCap, limit), [allBookedTrades, today, tradeCap, limit]);
  const quoteDay = rememberedDays.find(d => d.notes.length);
  // Notebook report: how your moods and tags line up with your trading days.
  const journalTrades = useMemo(() => allBookedTrades.map(t => ({ trade_date: t.trade_date, pnl: t.pnl, ruleBreak: t.reviewed !== false && !compliant(t) })), [allBookedTrades]);
  const nbDays = useMemo(() => notebookDays(entries, journalTrades), [entries, journalTrades]);
  const readiness = useMemo(() => readinessReport(sessionJournals, journalTrades, today), [sessionJournals, journalTrades, today]);
  const dayFacts = (day: string) => { const ts = allBookedTrades.filter(t => t.trade_date === day); return { pnl: Math.round(ts.reduce((s, t) => s + Number(t.pnl), 0) * 100) / 100, trades: ts.length, ruleBreaks: ts.filter(t => t.reviewed !== false && !compliant(t)).length, lockedTrades: ts.filter(t => t.broke_lock).length }; };
  // Your last trading day before `day` and its result: a red last session adds to the Tilt Risk Score.
  const lastSessionBefore = (day: string) => {
    const prev = allBookedTrades.filter(t => t.trade_date < day).reduce<string | null>((m, t) => (!m || t.trade_date > m ? t.trade_date : m), null);
    return prev ? { day: prev, pnl: dayFacts(prev).pnl } : null;
  };
  const pnlFor = (day: string) => allBookedTrades.some(t => t.trade_date === day) ? dayFacts(day).pnl : null;
  // Latest lesson written before the selected day, and the commitment from last week's review.
  const lessonBefore = (day: string) => { const j = sessionJournals.filter(x => x.journal_date < day && x.post_lesson.trim()).sort((a, b) => b.journal_date.localeCompare(a.journal_date))[0]; return j ? { day: j.journal_date, text: j.post_lesson.trim() } : null; };
  const commitmentFor = (day: string) => { const ws = weekStartOf(day); const w = weeklyReviews.filter(r => r.week_start < ws && r.practise_behaviour.trim()).sort((a, b) => b.week_start.localeCompare(a.week_start))[0]; return w ? w.practise_behaviour.trim() : null; };
  const archiveDays: ArchiveDay[] = useMemo(() => {
    const days = new Set<string>([...allBookedTrades.map(t => t.trade_date), ...sessionJournals.map(j => j.journal_date), ...entries.map(e => e.entry_date)]);
    return [...days].sort((a, b) => b.localeCompare(a)).map(day => {
      const ts = allBookedTrades.filter(t => t.trade_date === day);
      return {
        day, trades: ts.length, pnl: ts.length ? Math.round(ts.reduce((s, t) => s + Number(t.pnl), 0) * 100) / 100 : null,
        journal: sessionJournals.find(j => j.journal_date === day) ?? null,
        notes: entries.filter(e => e.entry_date === day).sort((a, b) => (a.entry_time ?? '').localeCompare(b.entry_time ?? '')).map(e => ({ id: e.id, time: e.entry_time, mood: e.mood, tags: e.tags ?? [], body: e.body })),
      };
    });
  }, [allBookedTrades, sessionJournals, entries]);
  const moodReport = useMemo(() => byMood(nbDays), [nbDays]);
  const tagReport = useMemo(() => byTag(nbDays), [nbDays]);
  const usedTags = useMemo(() => [...new Set([...PRESET_TAGS, ...entries.flatMap(e => e.tags ?? [])])], [entries]);
  const shownEntries = nbShowAll ? entries : entries.slice(0, 12);
  const showStopScreen = goState === 'stop' && (stopClosedAt === null || now - stopClosedAt > STOP_RESHOW_MINUTES * 60000);
  const showWaitScreen = goState === 'wait' && !!lastLoss && waitClosedFor !== lastLoss.id;
  // Green-day reminders: your past days where you were up and gave it back, and what trading on while green has done.
  const dayPaths: DayPath[] = useMemo(() => {
    const m = new Map<string, Trade[]>();
    allBookedTrades.forEach(t => m.set(t.trade_date, [...(m.get(t.trade_date) ?? []), t]));
    return [...m].map(([day, ts]) => ({ day, pnls: [...ts].sort(byTradeOrder).map(t => Number(t.pnl)) }));
  }, [allBookedTrades]);
  const giveBacks = useMemo(() => greenGiveBacks(dayPaths, 3, today).map(g => ({ ...g, notes: notesFor(g.day) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dayPaths, today, entries]);
  const whileGreen = useMemo(() => tradesWhileGreen(dayPaths, today), [dayPaths, today]);
  const lastWin = lastTodayTrade && Number(lastTodayTrade.pnl) > 0 ? lastTodayTrade : null;
  const showTargetScreen = goState === 'done' && (targetClosedAt === null || now - targetClosedAt > STOP_RESHOW_MINUTES * 60000);
  const showGreenScreen = goState === 'go' && todayPnl > 0 && !!lastWin && greenClosedFor !== lastWin.id;
  const lockedTrades = trades.filter(t => t.broke_lock);
  const lockedPnl = lockedTrades.reduce((s, t) => s + Number(t.pnl), 0);
  const shownTrades = trades.filter(t => filter === 'all' ? true : filter === 'review' ? needsReview(t) : needsReview(t) ? false : filter === 'compliant' ? compliant(t) : !compliant(t));
  // One point per trading day for the dashboard charts.
  const chartDays = useMemo(() => { const m = new Map<string, number>(); bookedTrades.forEach(t => m.set(t.trade_date, (m.get(t.trade_date) ?? 0) + Number(t.pnl))); return [...m].map(([day, pnl]) => ({ day, pnl: Math.round(pnl * 100) / 100 })); }, [bookedTrades]);

  async function handleAuth(e: FormEvent) {
    e.preventDefault(); if (!supabase) return;
    setAuthMessage(''); setSaving(true);
    const result = authMode === 'signin'
      ? await supabase.auth.signInWithPassword({ email, password })
      : await supabase.auth.signUp({ email, password });
    if (result.error) setAuthMessage(result.error.message);
    else if (authMode === 'signup' && !result.data.session) setAuthMessage('Account created. Check your email to confirm, then sign in.');
    else setAuthMessage('');
    setSaving(false);
  }

  function editTrade(trade: Trade) {
    setEditingTradeId(trade.id);
    setForm({
      trade_date: trade.trade_date,
      trade_time: trade.trade_time ?? '',
      exit_date: trade.exit_date ?? '',
      exit_time: trade.exit_time ? trade.exit_time.slice(0, 5) : '',
      symbol: trade.symbol,
      direction: trade.direction,
      contracts: trade.contracts != null ? String(trade.contracts) : '',
      pnl: String(trade.pnl),
      setup_valid: trade.setup_valid,
      confirmation_waited: trade.confirmation_waited,
      emotion: trade.emotion,
      notes: trade.notes ?? '',
    });
    setStatus('');
    setDayPopup(null);
    setShowForm(true);
  }

  function cancelTradeEdit() {
    setEditingTradeId(null);
    setForm({ trade_date: todayLocal(), trade_time: nowTime(), symbol: 'XAUUSD', direction: 'Long', contracts: '', exit_date: '', exit_time: '', pnl: '', setup_valid: true, confirmation_waited: true, emotion: 'Calm', notes: '' });
    setShowForm(false);
  }

  // Opens an empty trade form with the clicked calendar date filled in.
  function newTradeOn(day: string) {
    setDayPopup(null);
    setEditingTradeId(null);
    setForm({ trade_date: day, trade_time: nowTime(), symbol: 'XAUUSD', direction: 'Long', contracts: '', exit_date: '', exit_time: '', pnl: '', setup_valid: true, confirmation_waited: true, emotion: 'Calm', notes: '' });
    setShowForm(true);
  }

  // Calendar click: days with trades show them first, empty days go straight to the form.
  function openDay(day: string) {
    setSelectedDay(day);
    setStatus('');
    cancelTradeEdit();
    if (bookedTrades.some(t => t.trade_date === day)) setDayPopup(day);
    else newTradeOn(day);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function addTrade(e: FormEvent) {
    e.preventDefault(); if (!supabase || !sessionUser) return;
    if (!form.pnl.trim() || !Number.isFinite(Number(form.pnl))) { setStatus('Enter a valid trade P&L.'); return; }
    const exitMsg = exitProblem(form.trade_date, form.trade_time, form.exit_date, form.exit_time);
    if (exitMsg) { setStatus(exitMsg); return; }
    const contractsUsed = Number(form.contracts);
    if (!form.contracts.trim() || !Number.isFinite(contractsUsed) || contractsUsed < 0.01 || Math.abs(contractsUsed * 100 - Math.round(contractsUsed * 100)) > 1e-6) { setStatus('Enter your lot size as a number with up to 2 decimals, at least 0.01 (for example 0.80).'); return; }
    setSaving(true); setStatus('');
    const tradeValues = {
      user_id: sessionUser.id, trade_date: form.trade_date, trade_time: form.trade_time || null, exit_date: form.exit_date || (form.exit_time ? form.trade_date : null), exit_time: form.exit_time || null, symbol: form.symbol.trim().toUpperCase(), direction: form.direction,
      contracts: contractsUsed,
      pnl: Number(form.pnl), setup_valid: form.setup_valid, confirmation_waited: form.confirmation_waited,
      emotion: form.emotion, notes: form.notes.trim(),
    };
    // The size check runs only when a NEW trade is logged for today, against the rules as they stood before this trade.
    // Back-dated trades and edits are not re-judged.
    const oversizedAtEntry = !editingTradeId && form.trade_date === todayLocal() && contractsUsed > allowedContracts + SIZE_TOLERANCE;
    // A new trade for today logged while the banner said STOP, DONE or WAIT is marked, so the cost of overtrading shows up in the stats.
    const lockAtEntry = !editingTradeId && form.trade_date === todayLocal() ? (guardrailHit ? 'stop' : dayDone ? 'after-target' : cooldownMinutesLeft > 0 ? 'cooldown' : null) : null;
    const insertRow = { ...tradeValues, size_rule_broken: oversizedAtEntry, ...(lockAtEntry ? { broke_lock: lockAtEntry } : {}) };
    // Saving an edit is your review: it marks an imported trade as reviewed.
    const result = editingTradeId
      ? await writeWithFallback({ ...tradeValues, reviewed: true }, r => supabase.from('trades').update(r).eq('id', editingTradeId).eq('user_id', sessionUser.id).select().single())
      : await writeWithFallback(insertRow, r => supabase.from('trades').insert(r).select().single());
    if (result.error) {
      setStatus(`Could not ${editingTradeId ? 'update' : 'save'} trade: ${result.error.message}`);
    } else if (result.data) {
      const savedTrade = result.data as Trade;
      setTrades(current => {
        const withoutEdited = current.filter(t => t.id !== savedTrade.id);
        return [savedTrade, ...withoutEdited].sort((a, b) =>
          b.trade_date.localeCompare(a.trade_date) ||
          (b.trade_time ?? '').localeCompare(a.trade_time ?? '') ||
          b.created_at.localeCompare(a.created_at)
        );
      });
      setStatus(editingTradeId ? 'Trade updated. Equity, daily P&L and target progress refreshed.' : oversizedAtEntry ? `Trade saved and marked OVERSIZED: you traded ${lots(contractsUsed)} lots and the guard allowed ${lots(allowedContracts)}. It counts as a rule break. Equity is now ${money(overallEquity + Number(tradeValues.pnl))}.` : `Trade saved. Equity is now ${money(overallEquity + Number(tradeValues.pnl))}.`);
      setEditingTradeId(null);
      setForm({ trade_date: todayLocal(), trade_time: nowTime(), symbol: 'XAUUSD', direction: 'Long', contracts: '', exit_date: '', exit_time: '', pnl: '', setup_valid: true, confirmation_waited: true, emotion: 'Calm', notes: '' });
      setShowForm(false);
      // Refresh the saved compounding snapshot in the background without relying
      // on a second trades fetch for the visible progress bar to update.
      void loadData();
    }
    setSaving(false);
  }


  async function deleteTrade(trade: Trade) {
    if (!supabase || !sessionUser) return;
    const todaysLoss = bookedDate(trade) === todayLocal() && Number(trade.pnl) < 0;
    const confirmed = window.confirm(todaysLoss
      ? `This is one of TODAY'S LOSSES (${money(Number(trade.pnl))}). Deleting it can lift today's STOP, but it does not give the money back.\n\nOnly delete it if it was logged by mistake. Delete it?`
      : `Delete the ${trade.symbol} trade from ${trade.trade_date} with P&L ${money(Number(trade.pnl))}? This cannot be undone.`);
    if (!confirmed) return;
    setSaving(true);
    setStatus('');
    const { error } = await supabase.from('trades').delete().eq('id', trade.id).eq('user_id', sessionUser.id);
    if (error) {
      setStatus(`Could not delete trade: ${error.message}`);
    } else {
      setTrades(items => items.filter(item => item.id !== trade.id));
      setStatus(`Trade deleted. Equity is now ${money(overallEquity - Number(trade.pnl))}.`);
      if (editingTradeId === trade.id) cancelTradeEdit();
    }
    setSaving(false);
  }

  async function saveCashMovement(e: FormEvent) {
    e.preventDefault(); if (!supabase || !sessionUser) return;
    const amount = Number(cashForm.amount);
    if (!Number.isFinite(amount) || amount <= 0) { setStatus('Enter a positive amount for the deposit or withdrawal.'); return; }
    const isEdit = cashEditingId !== null;
    if (seasonStart && cashForm.movement_date < seasonStart) { setStatus(`Not saved: this ${cashForm.movement_type} is dated ${longDate(cashForm.movement_date)}, before your fresh start on ${longDate(seasonStart)}. It would never be counted. Change the date to ${longDate(seasonStart)} or later, or move your fresh start on Capital & cash flow.`); return; }
    if (!isEdit && redDayDeposit && !depositAck) { setStatus(`Today is ${money(todayPnl)}. Read the warning above the button and tick the box if you still want to record this deposit.`); return; }
    setSaving(true); setStatus('');
    const values = { movement_date: cashForm.movement_date, movement_type: cashForm.movement_type, amount, notes: cashForm.notes.trim() || (isOpeningDeposit ? 'Opening balance (fresh start)' : '') };
    // Editing keeps the original "made after a losing day" mark; it is only set when a deposit is first recorded.
    const { data, error } = isEdit
      ? await supabase.from('cash_movements').update(values).eq('id', cashEditingId).eq('user_id', sessionUser.id).select().single()
      : await supabase.from('cash_movements').insert({ ...values, user_id: sessionUser.id, after_loss_day: redDayDeposit }).select().single();
    if (error) setStatus(`Could not save cash movement: ${error.message}`);
    else {
      const saved = data as CashMovement;
      setCashMovements(items => [saved, ...items.filter(m => m.id !== saved.id)].sort((a, b) => b.movement_date.localeCompare(a.movement_date) || b.created_at.localeCompare(a.created_at)));
      setCashForm({ movement_date: todayLocal(), movement_type: 'deposit', amount: '', notes: '' }); setCashEditingId(null); setDepositAck(false); void loadData();
      setStatus(isEdit ? 'Deposit/withdrawal updated. Equity recalculated.' : isOpeningDeposit ? 'Opening balance saved. Your equity now starts from it.' : redDayDeposit ? 'Deposit saved and marked as made after a losing day.' : 'Deposit/withdrawal saved.');
    }
    setSaving(false);
  }

  // Saves a notebook entry (new, or the one being edited). Returns true when it worked.
  async function saveEntry(values: { entry_date: string; entry_time: string; mood: number; tags: string[]; body: string }, editingId: string | null = null): Promise<boolean> {
    if (!supabase || !sessionUser) return false;
    if (!values.body.trim() && values.tags.length === 0) { setStatus('Write a few words or pick a tag before saving.'); return false; }
    setSaving(true);
    const row = { user_id: sessionUser.id, entry_date: values.entry_date, entry_time: values.entry_time || null, mood: values.mood, tags: values.tags, body: values.body.trim() };
    const { data, error } = editingId
      ? await supabase.from('journal_entries').update(row).eq('id', editingId).eq('user_id', sessionUser.id).select().single()
      : await supabase.from('journal_entries').insert(row).select().single();
    setSaving(false);
    if (error) { setStatus(`Could not save the notebook entry: ${error.message}`); return false; }
    const saved = data as NotebookRow;
    setEntries(list => [saved, ...list.filter(e => e.id !== saved.id)].sort((a, b) => b.entry_date.localeCompare(a.entry_date) || (b.entry_time ?? '').localeCompare(a.entry_time ?? '')));
    setStatus(editingId ? 'Notebook entry updated.' : 'Saved to your notebook.');
    return true;
  }

  async function submitNotebook(e: FormEvent) {
    e.preventDefault();
    const custom = nbForm.custom.split(',').map(t => t.trim()).filter(Boolean);
    const tags = [...new Set([...nbForm.tags, ...custom])];
    if (await saveEntry({ ...nbForm, entry_date: journalDate, tags }, nbEditingId)) { setNbForm(emptyEntry(journalDate)); setNbEditingId(null); }
  }

  function editEntry(entry: NotebookRow) {
    setNbEditingId(entry.id);
    setNbForm({ entry_date: entry.entry_date, entry_time: (entry.entry_time ?? '').slice(0, 5), mood: entry.mood, tags: entry.tags ?? [], custom: '', body: entry.body });
    setJournalDate(entry.entry_date); setJournalTab('during'); setDayPopup(null); setView('daily');
  }

  async function deleteEntry(entry: NotebookRow) {
    if (!supabase || !sessionUser || !window.confirm('Delete this notebook entry?')) return;
    const { error } = await supabase.from('journal_entries').delete().eq('id', entry.id).eq('user_id', sessionUser.id);
    if (error) setStatus(`Could not delete the entry: ${error.message}`);
    else { setEntries(list => list.filter(e => e.id !== entry.id)); if (nbEditingId === entry.id) { setNbEditingId(null); setNbForm(emptyEntry()); } }
  }

  // Opens the Daily journal on a day (default today), on the given tab.
  function openJournal(day = todayLocal(), tab: JournalTab = 'pre') {
    setJournalDate(day); setJournalTab(tab);
    if (!nbEditingId) setNbForm(emptyEntry(day));
    setDayPopup(null);
    setView('daily');
  }
  function openNotebook(day?: string) {
    if (day) { setNbEditingId(null); setNbForm(emptyEntry(day)); }
    openJournal(day ?? journalDate, 'during');
  }

  function editCashMovement(m: CashMovement) {
    setCashEditingId(m.id);
    setCashForm({ movement_date: m.movement_date, movement_type: m.movement_type, amount: String(m.amount), notes: m.notes ?? '' });
    setDepositAck(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function deleteCashMovement(m: CashMovement) {
    if (!supabase || !sessionUser) return;
    if (!window.confirm(`Delete this ${m.movement_type} of ${money(Number(m.amount))} from ${m.movement_date}? Your equity will be recalculated.`)) return;
    setSaving(true);
    const { error } = await supabase.from('cash_movements').delete().eq('id', m.id).eq('user_id', sessionUser.id);
    if (error) setStatus(`Could not delete: ${error.message}`);
    else { setCashMovements(items => items.filter(x => x.id !== m.id)); if (cashEditingId === m.id) { setCashEditingId(null); setCashForm({ movement_date: todayLocal(), movement_type: 'deposit', amount: '', notes: '' }); } setStatus('Deleted. Equity recalculated.'); void loadData(); }
    setSaving(false);
  }

  // One pre/post journal per day and one review per week: saving updates the existing one instead of adding a copy.
  async function saveJournal(j: SessionJournal): Promise<boolean> {
    if (!supabase || !sessionUser) return false;
    setSaving(true);
    const { id: _id, created_at: _c, ...rest } = j;
    const { data, error, droppedColumn } = await writeWithFallback({ ...rest, user_id: sessionUser.id, updated_at: new Date().toISOString() }, r => supabase.from('session_journals').upsert(r, { onConflict: 'user_id,journal_date' }).select().single());
    setSaving(false);
    if (error) { setStatus(`Could not save the journal: ${error.message}`); return false; }
    if (droppedColumn) setStatus('Journal saved, but your Tilt Risk Score and checklist answers were not stored: run supabase/migration-risk-score.sql in Supabase.');
    const saved = { ...emptyJournal(j.journal_date), ...(data as SessionJournal) };
    setSessionJournals(list => [saved, ...list.filter(x => x.journal_date !== saved.journal_date)].sort((a, b) => b.journal_date.localeCompare(a.journal_date)));
    return true;
  }
  async function saveWeekly(w: WeeklyReview): Promise<boolean> {
    if (!supabase || !sessionUser) return false;
    setSaving(true);
    const { id: _id, created_at: _c, ...rest } = w;
    const { data, error } = await supabase.from('weekly_reviews').upsert({ ...rest, user_id: sessionUser.id, updated_at: new Date().toISOString() }, { onConflict: 'user_id,week_start' }).select().single();
    setSaving(false);
    if (error) { setStatus(`Could not save the weekly review: ${error.message}`); return false; }
    const saved = data as WeeklyReview;
    setWeeklyReviews(list => [saved, ...list.filter(x => x.week_start !== saved.week_start)].sort((a, b) => b.week_start.localeCompare(a.week_start)));
    return true;
  }
  async function setFreshStart(date: string | null) {
    if (!supabase || !sessionUser) return;
    if (date && !window.confirm(`Start fresh from ${date}?\n\nFrom that day your equity, P&L, stats, calendar, charts and trade history count from zero. Nothing is deleted: older trades and every journal note stay in the Journal archive, and you can undo this any time.`)) return;
    setSaving(true);
    const { data, error } = await supabase.from('profiles').update({ fresh_start_date: date }).eq('id', sessionUser.id).select().single();
    if (error) { setSaving(false); setStatus(`Could not set the fresh start: ${error.message}. Run supabase/migration-session-journal.sql in Supabase first.`); return; }
    setProfile(data as Profile);
    const amount = Number(openingBalance);
    if (date && openingBalance.trim() && Number.isFinite(amount) && amount > 0) {
      const { data: dep, error: depErr } = await supabase.from('cash_movements').insert({ user_id: sessionUser.id, movement_date: date, movement_type: 'deposit', amount, notes: 'Opening balance (fresh start)', after_loss_day: false }).select().single();
      if (depErr) setStatus(`Fresh start set, but the opening balance could not be saved: ${depErr.message}`);
      else { setCashMovements(items => [dep as CashMovement, ...items]); setOpeningBalance(''); }
    }
    setSaving(false);
    setStatus(date ? `Fresh start set: the app now counts from ${date}. Your older days are in the Journal archive.` : 'Fresh start removed: the app counts all your history again.');
  }

  async function addOpeningBalance() {
    if (!supabase || !sessionUser || !seasonStart) return;
    const amount = Number(openingBalance);
    if (!Number.isFinite(amount) || amount <= 0) { setStatus('Enter your opening balance as a positive number.'); return; }
    setSaving(true);
    const { data, error } = await supabase.from('cash_movements').insert({ user_id: sessionUser.id, movement_date: seasonStart, movement_type: 'deposit', amount, notes: 'Opening balance (fresh start)', after_loss_day: false }).select().single();
    setSaving(false);
    if (error) { setStatus(`Could not save the opening balance: ${error.message}`); return; }
    setCashMovements(items => [data as CashMovement, ...items]);
    setOpeningBalance('');
    setStatus(`Opening balance of ${money(amount)} saved. Your equity now starts from it.`);
  }

  async function sendPasswordReset(e: FormEvent) {
    e.preventDefault(); if (!supabase) return;
    setSaving(true); setAuthMessage('');
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin });
    setSaving(false);
    setAuthMessage(error ? error.message : 'If that email has an account, a reset link is on its way. Open it on this device.');
  }

  async function saveNewPassword(e: FormEvent) {
    e.preventDefault(); if (!supabase) return;
    if (newPassword.length < 6) { setAuthMessage('Use at least 6 characters.'); return; }
    setSaving(true); setAuthMessage('');
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    setSaving(false);
    if (error) { setAuthMessage(error.message); return; }
    setRecovering(false); setNewPassword('');
    window.history.replaceState(null, '', window.location.pathname);
    setStatus('Password updated. You are signed in.');
  }

  async function saveSettings(e: FormEvent) {
    e.preventDefault(); if (!supabase || !sessionUser) return;
    const l = Number(dailyLimit), c = Number(maxTrades), b = Number(baseContracts);
    const g = goalMode === 'none' ? 0 : Number(goalValue);
    if (goalMode !== 'none' && (!Number.isFinite(g) || g <= 0 || (goalMode === 'percent' && g > 100))) { setStatus(goalMode === 'percent' ? 'Enter a daily goal between 0 and 100 percent of your balance.' : 'Enter a daily goal amount greater than 0.'); return; }
    if (!Number.isFinite(l) || l <= 0 || !Number.isInteger(c) || c < 1 || c > MAX_TRADES_ALLOWED) { setStatus(`Use a positive loss limit and a whole-number trade cap between 1 and ${MAX_TRADES_ALLOWED}.`); return; }
    if (!Number.isFinite(b) || b < 0.01 || b > 100 || Math.abs(b * 100 - Math.round(b * 100)) > 1e-6) { setStatus('Use a lot size between 0.01 and 100, with up to 2 decimals, for your normal size.'); return; }
    // Loosening your limits is only allowed before your first trade of the day. Mid-session is exactly when tilt wants
    // "just one more", so stricter changes go through any time, looser ones wait until tomorrow.
    const sessionStarted = todayEntryCount > 0 || todayTrades.length > 0;
    const goalLoosened = activeGoalMode !== 'none' && (goalMode === 'none' || goalMode !== activeGoalMode || g > activeGoalValue);
    const loosened = l > Math.abs(baseLimit) || c > baseTradeCap || b > normalSize + SIZE_TOLERANCE || goalLoosened;
    if (sessionStarted && loosened) {
      setStatus(`Your session has started (${todayTrades.length} ${todayTrades.length === 1 ? 'trade' : 'trades'} today). You can make your limits stricter now, but a bigger loss limit, more trades, bigger size or a different goal can only be set before your first trade of the day. Change it tomorrow, with a clear head.`);
      return;
    }
    setSaving(true);
    const { data, error } = await supabase.from('profiles').upsert({ id: sessionUser.id, daily_loss_limit: l, max_trades: c, base_contracts: b, goal_mode: goalMode, goal_value: g }).select().single();
    if (error) setStatus(`Could not save settings: ${error.message}`);
    else { setProfile(data as Profile); setStatus('Risk settings saved. These are journal guardrails, not a broker lockout.'); }
    setSaving(false);
  }

  function exportCSV() {
    const headers = ['trade_date','trade_time','exit_date','exit_time','symbol','direction','lots','pnl_cad','setup_valid','confirmation_waited','size_rule_broken','taken_while_locked','reviewed','emotion','notes','created_at'];
    const quote = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const rows = trades.map(t => [t.trade_date, t.trade_time ?? '', t.exit_date ?? '', t.exit_time ?? '', t.symbol, t.direction, t.contracts ?? '', Number(t.pnl), t.setup_valid, t.confirmation_waited, Boolean(t.size_rule_broken), t.broke_lock ?? '', t.reviewed !== false, t.emotion, t.notes, t.created_at]);
    const csv = [headers, ...rows].map(row => row.map(quote).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = `trade-discipline-${todayLocal()}.csv`; link.click();
    URL.revokeObjectURL(url);
  }

  async function chooseImportFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; e.target.value = '';
    if (!file) return;
    if (file.size > 5_000_000) { setStatus('That file is too big for an import (limit 5 MB). Export a shorter date range.'); return; }
    const parsed = parseTradeReport(await file.text());
    const { fresh, duplicates } = splitDuplicates(parsed.trades, allTrades);
    setImportPreview({ fileName: file.name, fresh, duplicates, skipped: parsed.skipped, problems: parsed.problems });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function confirmImport() {
    if (!supabase || !sessionUser || !importPreview || importPreview.fresh.length === 0) return;
    setSaving(true); setStatus('');
    const rows = importPreview.fresh.map(t => ({ ...t, user_id: sessionUser.id, setup_valid: true, confirmation_waited: true, emotion: 'Calm', notes: 'Imported from broker report', size_rule_broken: false, reviewed: false }));
    for (let i = 0; i < rows.length; i += 200) {
      let { error } = await supabase.from('trades').insert(rows.slice(i, i + 200));
      // Database not updated yet: save without the review flag rather than fail.
      if (error && error.message.includes('reviewed')) ({ error } = await supabase.from('trades').insert(rows.slice(i, i + 200).map(({ reviewed: _r, ...rest }) => rest)));
      if (error) { setStatus(`Import stopped after ${i} trades: ${error.message}. Nothing after that was saved, so you can fix it and import again; trades already saved are skipped as duplicates.`); setSaving(false); void loadData(); return; }
    }
    setStatus(`Imported ${rows.length} trade${rows.length === 1 ? '' : 's'} into your journal. The calendar and totals are updated.`);
    setImportPreview(null); setSaving(false); void loadData();
  }

  async function signOut() { await supabase?.auth.signOut(); setTrades([]); setProfile(null); }

  if (!configured) return <main className="setup-page"><div className="setup-card"><div className="brand-mark">TD</div><p className="eyebrow">YOUR PRIVATE TRADING JOURNAL</p><h1>Let's connect your journal.</h1><p className="muted">Add your Supabase project URL and publishable/anon key to a local <code>.env.local</code> file. Then run the SQL in <code>supabase/schema.sql</code>. Full setup instructions are in README.md.</p><pre>NEXT_PUBLIC_SUPABASE_URL=...{`\n`}NEXT_PUBLIC_SUPABASE_ANON_KEY=...</pre></div></main>;
  if (loading && !sessionUser) return <main className="setup-page"><div className="loading-dot"/><p className="muted">Opening your journal…</p></main>;
  if (recovering) return <main className="setup-page"><div className="auth-card"><div className="brand-mark">TD</div><p className="eyebrow">TRADE DISCIPLINE</p><h1>Set a new password</h1>{sessionUser ? <form onSubmit={saveNewPassword} className="stack"><label>New password<input type="password" value={newPassword} onChange={e => setNewPassword(e.target.value)} required minLength={6} autoComplete="new-password" placeholder="At least 6 characters"/></label><button className="button primary full" disabled={saving}>{saving ? 'Please wait…' : 'Save new password'}</button></form> : <p className="muted">Checking your reset link… If nothing happens, the link may have expired. <button className="text-button" onClick={() => { setRecovering(false); setAuthMode('reset'); }}>Send a new one</button></p>}{authMessage && <p className="notice">{authMessage}</p>}</div></main>;
  if (!sessionUser && authMode === 'reset') return <main className="setup-page"><div className="auth-card"><div className="brand-mark">TD</div><p className="eyebrow">TRADE DISCIPLINE</p><h1>Reset your password</h1><p className="muted">Enter your email and we will send you a link to set a new password.</p><form onSubmit={sendPasswordReset} className="stack"><label>Email<input type="email" value={email} onChange={e => setEmail(e.target.value)} required autoComplete="email" placeholder="you@example.com"/></label><button className="button primary full" disabled={saving}>{saving ? 'Please wait…' : 'Send reset link'}</button></form>{authMessage && <p className="notice">{authMessage}</p>}<p className="auth-switch"><button className="text-button" onClick={() => { setAuthMode('signin'); setAuthMessage(''); }}>Back to sign in</button></p></div></main>;
  if (!sessionUser) return <main className="setup-page"><div className="auth-card"><div className="brand-mark">TD</div><p className="eyebrow">TRADE DISCIPLINE</p><h1>Trade the plan.<br/><em>Protect the account.</em></h1><p className="muted">A private trading journal built around execution, risk and emotional patterns.</p><form onSubmit={handleAuth} className="stack"><label>Email<input type="email" value={email} onChange={e => setEmail(e.target.value)} required autoComplete="email" placeholder="you@example.com"/></label><label>Password<input type="password" value={password} onChange={e => setPassword(e.target.value)} required minLength={6} autoComplete={authMode === 'signin' ? 'current-password' : 'new-password'} placeholder="At least 6 characters"/></label><button className="button primary full" disabled={saving}>{saving ? 'Please wait…' : authMode === 'signin' ? 'Sign in' : 'Create account'}</button></form>{authMode === 'signin' && <p className="auth-switch"><button className="text-button" onClick={() => { setAuthMode('reset'); setAuthMessage(''); }}>Forgot password?</button></p>}{authMessage && <p className="notice">{authMessage}</p>}<p className="auth-switch">{authMode === 'signin' ? 'New here?' : 'Already have an account?'} <button className="text-button" onClick={() => { setAuthMode(authMode === 'signin' ? 'signup' : 'signin'); setAuthMessage(''); }}>{authMode === 'signin' ? 'Create an account' : 'Sign in'}</button></p><p className="tiny muted">Your journal is private to your account. Do not store broker passwords or API keys here.</p></div></main>;

  return <main className="app-shell">
    {showStopScreen && <TiltScreen mode="stop" reasons={stopReasons} todayPnl={todayPnl} todayCount={todayTrades.length} minutesLeft={0} maxSize="" remembered={rememberedDays} giveBacks={giveBacks} whileGreen={whileGreen} broken={brokenDays} saving={saving} onSaveNote={(text, mood) => saveEntry({ entry_date: today, entry_time: nowTime(), mood, tags: ['Tilt', 'During the session'], body: text })} onClose={() => setStopClosedAt(Date.now())} />}
    {showTargetScreen && <TiltScreen mode="target" selfStopped={!targetReached} reasons={stopReasons} todayPnl={todayPnl} todayCount={todayTrades.length} minutesLeft={0} maxSize="" remembered={rememberedDays.slice(0, 2)} giveBacks={giveBacks} whileGreen={whileGreen} broken={brokenDays} saving={saving} onSaveNote={(text, mood) => saveEntry({ entry_date: today, entry_time: nowTime(), mood, tags: ['Green day', 'Stopped on time'], body: text })} onClose={() => setTargetClosedAt(Date.now())} />}
    {showGreenScreen && <TiltScreen mode="green" reasons={[]} todayPnl={todayPnl} todayCount={todayTrades.length} minutesLeft={0} maxSize={`${lots(allowedContracts)} ${allowedContracts === 1 ? 'lot' : 'lots'}`} remembered={rememberedDays.slice(0, 1)} giveBacks={giveBacks} whileGreen={whileGreen} target={dailyTarget > 0 ? dailyTarget : null} broken={brokenDays} saving={saving} onSaveNote={(text, mood) => saveEntry({ entry_date: today, entry_time: nowTime(), mood, tags: ['Green day', 'During the session'], body: text })} onLockIn={() => { setGreenClosedFor(lastWin?.id ?? null); lockInGreenDay(); }} onClose={() => setGreenClosedFor(lastWin?.id ?? null)} />}
    {!showStopScreen && showWaitScreen && <TiltScreen mode="wait" reasons={[]} todayPnl={todayPnl} todayCount={todayTrades.length} minutesLeft={cooldownMinutesLeft} maxSize={`${lots(allowedContracts)} ${allowedContracts === 1 ? 'lot' : 'lots'}`} remembered={rememberedDays.slice(0, 2)} broken={brokenDays} saving={saving} onSaveNote={(text, mood) => saveEntry({ entry_date: today, entry_time: nowTime(), mood, tags: ['After a loss', 'During the session'], body: text })} onClose={() => setWaitClosedFor(lastLoss?.id ?? null)} />}
    <aside className="sidebar"><div className="brand-row"><div className="brand-mark small">TD</div><div><strong>TRADE</strong><span>DISCIPLINE</span></div></div><nav className="side-nav" aria-label="Sections">{VIEWS.map(v => <Fragment key={v.key}>{v.group && <div className="side-label">{v.group}</div>}<button type="button" className={`nav-item ${view === v.key ? 'active' : ''}`} aria-current={view === v.key ? 'page' : undefined} onClick={() => setView(v.key)}><span className="nav-icon">{v.icon}</span> <span>{v.label}</span>{v.key === 'home' && goState !== 'go' && <em className={`nav-badge nav-${goState}`}>{goState.toUpperCase()}</em>}{v.key === 'daily' && !preDone && <em className="nav-badge nav-wait">TO DO</em>}</button></Fragment>)}</nav><div className="sidebar-bottom"><div className="profile-dot">{(sessionUser.email ?? 'T').slice(0,1).toUpperCase()}</div><div className="profile-email">{sessionUser.email}<span>Personal live account</span></div><button className="icon-button" title="Sign out" onClick={signOut}>↗</button></div></aside>
    <section className="main-content">
<div className={`go-banner go-${goState}`} role="status">{goState === 'stop' && !showStopScreen && <button type="button" className="button secondary go-reopen" onClick={() => setStopClosedAt(null)}>Show STOP screen</button>}{goState === 'done' && !showTargetScreen && <button type="button" className="button secondary go-reopen" onClick={() => setTargetClosedAt(null)}>Show reminder</button>}{goState === 'go' && todayPnl > 0 && <button type="button" className="button secondary go-reopen" onClick={lockInGreenDay}>Lock in my green day</button>}<div className="go-word">{goState === 'stop' ? 'STOP' : goState === 'done' ? 'DONE' : goState === 'wait' ? 'WAIT' : 'GO'}</div><div className="go-detail"><strong>{goState === 'stop' ? 'No more trades today' : goState === 'done' ? (targetReached ? 'Target reached. You are done for today.' : 'Green day locked in. You are done for today.') : goState === 'wait' ? `Cooldown: about ${cooldownMinutesLeft} min left` : 'You can trade. Stick to your plan.'}</strong><p>{goState === 'stop' ? stopReasons.join(' · ') + '. Close the platform and leave the room.' : goState === 'done' ? 'Close the platform. Do not size up to make more.' : goState === 'wait' ? `Step away from the screen. When it ends, your max size is ${lots(allowedContracts)} ${allowedContracts === 1 ? 'lot' : 'lots'}.` : `Max size ${lots(allowedContracts)} ${allowedContracts === 1 ? 'lot' : 'lots'} · ${tradesLeft} ${tradesLeft === 1 ? 'trade' : 'trades'} left · ${money(lossRoom)} of room before your loss limit`}</p>{quoteDay && (goState === 'go' || goState === 'wait') && <p className="go-quote">Remember {longDate(quoteDay.day)} ({money(quoteDay.pnl)}): “{quoteDay.notes[0]}”</p>}<p className="tiny">{todayEntryCount} of {tradeCap} trades today · Daily P&amp;L {money(todayPnl)}. This is a journal warning, not a broker lockout.</p></div></div>
<header className="topbar"><div><p className="eyebrow">PERSONAL LIVE ACCOUNT</p><h1>Your trading cockpit</h1></div><div className="summary-strip" aria-label="Account summary"><div className="summary-chip" title="Deposited − withdrawn + all logged trade P&L. Matches your broker only if every trade and cash movement is logged."><span>Equity</span><strong className={overallEquity >= 0 ? '' : 'negative-text'}>{money(overallEquity)}</strong></div><div className="summary-chip"><span>Deposited</span><strong>{money(totalDeposited)}</strong></div><div className="summary-chip"><span>Withdrawn</span><strong>{money(totalWithdrawn)}</strong></div><div className="summary-chip" title="All-time total of every logged trade"><span>Overall P&amp;L</span><strong className={totalPnl >= 0 ? 'positive-text' : 'negative-text'}>{money(totalPnl)}</strong></div></div><div className="topbar-right"><span className="date-pill">{new Date().toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' })}</span><button type="button" className="button primary" onClick={() => { if (!editingTradeId) setForm(f => ({ ...f, trade_date: todayLocal(), trade_time: nowTime() })); setShowForm(true); }}>{sessionLocked ? 'Session over · log a trade already taken' : '＋ Log a trade'}</button></div></header>
      {showForm && <section className="panel form-panel"><div className="panel-heading"><div><p className="eyebrow">JOURNAL ENTRY</p><h2>{editingTradeId ? "Edit trade" : "Log a trade"}</h2></div><button type="button" className="icon-button" onClick={cancelTradeEdit}>×</button></div>{!editingTradeId && form.trade_date === todayLocal() && !preDone && <div className="notice warning">You have not done today&apos;s pre-session check. <button type="button" className="text-button" onClick={() => openJournal(today, 'pre')}>Do it now</button></div>}{editingTradeId && trades.find(t => t.id === editingTradeId)?.reviewed === false && <div className="notice warning"><strong>Imported trade, not reviewed yet.</strong> Set the emotion, setup and confirmation honestly for how this trade really went, then press Update. That marks it as reviewed and adds it to your stats.</div>}{sessionLocked && <div className="notice danger-text">Your session is locked: {stopReasons.join(' · ')}. Do not place another trade. If you already took a trade, still log it below so the analysis stays complete. A trade for today logged now is marked <strong>taken after STOP</strong>.</div>}{!sessionLocked && cooldownMinutesLeft > 0 && <div className="notice warning">Cooldown: about {cooldownMinutesLeft} min left after your last loss. Step away from the screen. A trade for today logged now is marked <strong>taken during cooldown</strong>.</div>}<form onSubmit={addTrade} className="trade-form"><label>Date<input type="date" value={form.trade_date} onChange={e => setForm({ ...form, trade_date: e.target.value })} required/></label><label>Trade time<input type="time" value={form.trade_time} onChange={e => setForm({ ...form, trade_time: e.target.value })} required/></label><label>Exit date (optional)<input type="date" value={form.exit_date} min={form.trade_date} onChange={e => setForm({ ...form, exit_date: e.target.value })}/></label><label>Exit time (optional)<input type="time" value={form.exit_time} onChange={e => setForm({ ...form, exit_time: e.target.value })}/></label><label>Symbol<input value={form.symbol} onChange={e => setForm({ ...form, symbol: e.target.value })} required/></label><label>Direction<select value={form.direction} onChange={e => setForm({ ...form, direction: e.target.value as 'Long' | 'Short' })}><option>Long</option><option>Short</option></select></label><label>Lots traded<input type="number" min="0.01" step="0.01" value={form.contracts} onChange={e => setForm({ ...form, contracts: e.target.value })} placeholder={`Allowed now: ${lots(allowedContracts)}`} required/></label><label>Net P&L (CAD)<input type="number" step="0.01" value={form.pnl} onChange={e => setForm({ ...form, pnl: e.target.value })} placeholder="e.g. -125.50" required/></label>{formOversized && !editingTradeId && form.trade_date === todayLocal() && <p className="notice danger-text wide"><strong>Oversized.</strong> The size guard allows {lots(allowedContracts)} {allowedContracts === 1 ? 'lot' : 'lots'} right now{allowedContracts === 0 ? ' (session is locked)' : ''}. If you traded {lots(formContracts)}, this will be saved as a rule break.</p>}<label>Emotion at entry<select value={form.emotion} onChange={e => setForm({ ...form, emotion: e.target.value })}><option>Calm</option><option>FOMO</option><option>Impatient</option><option>Frustrated</option><option>Revenge / recovery</option><option>Overconfident</option><option>Bored</option><option>Anxious</option></select></label><div className="toggle-row"><label className="check-label"><input type="checkbox" checked={form.setup_valid} onChange={e => setForm({ ...form, setup_valid: e.target.checked })}/> My setup was valid</label><label className="check-label"><input type="checkbox" checked={form.confirmation_waited} onChange={e => setForm({ ...form, confirmation_waited: e.target.checked })}/> I waited for confirmation</label></div><label className="wide">Notes / what happened<textarea rows={3} value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} placeholder="What did you see? What were you feeling? Did you follow the plan?"/></label>{status && <p className="notice danger-text wide">{status}</p>}<div className="form-actions wide"><p className="tiny muted">Log each trade honestly, including rule-breaking trades. This journal does not connect to your broker.</p><div className="button-row"><button type="submit" className="button primary" disabled={saving}>{saving ? 'Saving…' : editingTradeId ? 'Update trade' : 'Save trade'}</button>{editingTradeId && <button type="button" className="button secondary" onClick={cancelTradeEdit}>Cancel edit</button>}</div></div></form></section>}
      {dayPopup && <section className="panel form-panel"><div className="panel-heading"><div><p className="eyebrow">{dayPopup}</p><h2>Trades on this day</h2></div><button type="button" className="icon-button" onClick={() => setDayPopup(null)} aria-label="Close">×</button></div>{status && <p className="notice">{status}</p>}{trades.filter(t => bookedDate(t) === dayPopup).map(t => <p key={t.id}>{t.symbol} · {t.direction} · {money(Number(t.pnl))} <button type="button" className="button secondary" onClick={() => editTrade(t)}>Edit</button> <button type="button" className="button secondary" disabled={saving} onClick={() => deleteTrade(t)}>Delete</button></p>)}<button type="button" className="button primary" onClick={() => newTradeOn(dayPopup)}>＋ Add a trade</button><div className="day-note"><strong>Notebook for this day</strong>{entries.filter(e => e.entry_date === dayPopup).length === 0 ? <p className="tiny muted">Nothing written for this day yet.</p> : entries.filter(e => e.entry_date === dayPopup).map(e => <EntryCard key={e.id} entry={e} onEdit={() => editEntry(e)} onDelete={() => deleteEntry(e)} />)}<button type="button" className="button secondary" onClick={() => openNotebook(dayPopup)}>✎ Write about this day</button><p className="tiny muted">What you write on red days is shown back to you on the STOP screen and at the top of the app.</p></div></section>}
      {importPreview && <section className="panel import-panel"><div className="panel-heading"><div><p className="eyebrow">IMPORT</p><h2>Review before importing</h2><p className="muted tiny">{importPreview.fileName}</p></div><button type="button" className="icon-button" onClick={() => setImportPreview(null)} aria-label="Cancel import">×</button></div><div className="import-stats"><div><strong>{importPreview.fresh.length}</strong><span>new trades</span></div><div><strong>{importPreview.duplicates}</strong><span>already in journal</span></div><div><strong>{importPreview.skipped}</strong><span>rows skipped</span></div><div><strong className={importPreview.fresh.reduce((a, t) => a + t.pnl, 0) >= 0 ? 'positive-text' : 'negative-text'}>{money(importPreview.fresh.reduce((a, t) => a + t.pnl, 0))}</strong><span>net P&amp;L to add</span></div></div>{importPreview.problems.length > 0 && <div className="notice danger-text">{importPreview.problems.slice(0, 5).map((m, i) => <p key={i}>{m}</p>)}</div>}{importPreview.fresh.length > 0 && <div className="table-wrap"><table><thead><tr><th>Entry</th><th>Exit</th><th>Symbol</th><th>Side</th><th>Lots</th><th>P&amp;L</th></tr></thead><tbody>{importPreview.fresh.slice(0, 8).map((t, i) => <tr key={i}><td>{t.trade_date} {t.trade_time ?? ''}</td><td>{t.exit_date ?? '—'} {t.exit_time ?? ''}</td><td>{t.symbol}</td><td>{t.direction}</td><td>{lots(t.contracts)}</td><td className={t.pnl >= 0 ? 'positive-text' : 'negative-text'}>{money(t.pnl)}</td></tr>)}</tbody></table></div>}{importPreview.fresh.length > 8 && <p className="muted tiny">Showing the first 8 of {importPreview.fresh.length}.</p>}<p className="muted tiny">Imported trades are saved to your login only. They are marked <strong>Needs review</strong> and kept out of your rule-following stats until you edit each one and set the emotion, setup and confirmation honestly. Imports do not trigger the oversize flag.</p><div className="import-actions"><button className="button" onClick={confirmImport} disabled={saving || importPreview.fresh.length === 0}>{saving ? 'Importing…' : `Import ${importPreview.fresh.length} trade${importPreview.fresh.length === 1 ? '' : 's'}`}</button><button className="button secondary" onClick={() => setImportPreview(null)}>Cancel</button></div></section>}
      {status && <div className="status-banner" role="status">{status}<button onClick={() => setStatus('')} aria-label="Dismiss">×</button></div>}
      {view === 'home' && <div className="view"><section className={`panel jr-today ${preDone ? '' : 'todo'}`}>
        {!preDone ? <><div><p className="eyebrow">BEFORE YOU OPEN YOUR PLATFORM</p><h2>Do your pre-session check</h2><p className="muted tiny">Two minutes: how you feel, four honest questions, and your decision for today. I do not need to make money today. I need to make sound decisions today.</p></div><button type="button" className="button primary" onClick={() => openJournal(today, 'pre')}>Start pre-session check</button></>
        : <><div><p className="eyebrow">TODAY&apos;S CHECK-IN</p><h2 className="jr-today-line"><ScorePill score={todayJournal?.risk_score} /><DecisionPill d={todayJournal?.decision} />{todayJournal?.clarity != null && <span>Clarity {todayJournal.clarity}/10 · Energy {todayJournal.energy ?? '—'}/10</span>}</h2>
          {todayJournal?.decision === 'ready' && todayJournal.plan_setup && <p className="tiny">Plan: {todayJournal.plan_setup}</p>}
          {todayJournal?.decision === 'ready' && (planMaxLoss || planMaxTrades) && <p className="tiny muted">Today&apos;s limits: {money(Math.abs(limit))} max loss · {tradeCap} {tradeCap === 1 ? 'trade' : 'trades'}</p>}
          {commitmentFor(today) && <p className="tiny muted">This week you are practising: {commitmentFor(today)}</p>}</div>
          <div className="button-row">{todayTrades.length > 0 && !todayJournal?.post_completed_at ? <button type="button" className="button primary" onClick={() => openJournal(today, 'post')}>Do post-session review</button> : todayJournal?.post_completed_at ? <span className="tiny positive-text">Post-session review done ✓</span> : null}<button type="button" className="button secondary" onClick={() => openJournal(today, 'during')}>Write a note</button></div></>}
      </section></div>}
      {view === 'home' && <div id="calendar" className="view"><section className="panel calendar-panel"><div className="panel-heading calendar-heading"><div><p className="eyebrow">DAILY PERFORMANCE</p><h2>Trading calendar</h2><p className="muted tiny">Monthly P&amp;L: <strong className={monthPnl >= 0 ? 'positive-text' : 'negative-text'}>{money(monthPnl)}</strong> · {monthTrades.length} trades</p></div><div className="calendar-controls"><button type="button" className="button secondary" onClick={() => setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() - 1, 1))}>‹</button><strong>{calendarMonth.toLocaleDateString('en-CA', { month: 'long', year: 'numeric' })}</strong><button type="button" className="button secondary" onClick={() => setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1))}>›</button></div></div><div className="calendar-grid">{['Sun','Mon','Tue','Wed','Thu','Fri','Sat','Week'].map(d => <div key={d} className="calendar-weekday">{d}</div>)}{calendarWeeks.map((week, w) => { const ws = weekSummary(week, bookedTrades); return <Fragment key={`week-${w}`}>{week.map((day, i) => day ? <button type="button" key={day} onClick={() => openDay(day)} className={`calendar-day ${selectedDay === day ? 'selected' : ''} ${bookedTrades.some(t => t.trade_date === day) ? (dayPnl(day) >= 0 ? 'profit-day' : 'loss-day') : ''}`}><span>{Number(day.slice(-2))}</span>{bookedTrades.some(t => t.trade_date === day) && <strong>{money(dayPnl(day))}</strong>}</button> : <div key={`blank-${w}-${i}`} className="calendar-empty" />)}<div className={`calendar-week ${ws.trades ? (ws.pnl >= 0 ? 'profit-day' : 'loss-day') : ''}`}><span>Week {w + 1}</span>{ws.trades > 0 ? <><strong>{money(ws.pnl)}</strong><small>{ws.trades} {ws.trades === 1 ? 'trade' : 'trades'} · {ws.tradedDays} {ws.tradedDays === 1 ? 'day' : 'days'}</small></> : <small>No trades</small>}</div></Fragment>; })}</div><div className="selected-day-detail"><h3>{new Date(`${selectedDay}T12:00:00`).toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</h3>{selectedDayTrades.length ? <><p className={dayPnl(selectedDay) >= 0 ? 'positive-text' : 'negative-text'}>Daily P&amp;L: <strong>{money(dayPnl(selectedDay))}</strong></p><ul>{selectedDayTrades.map(t => <li key={t.id}>{t.trade_time ? `${t.trade_time.slice(0, 5)} · ` : ''}{t.symbol} · {t.direction} · <strong className={Number(t.pnl) >= 0 ? 'positive-text' : 'negative-text'}>{money(Number(t.pnl))}</strong> · {t.emotion}</li>)}</ul></> : <p className="muted tiny">No trades logged for this date.</p>}</div></section></div>}
      {view === 'home' && <div className="view"><PerformanceCharts days={chartDays} today={today} /></div>}
      {view === 'daily' && <div id="daily" className="view"><h1 className="view-title">Daily journal</h1><section className="panel">
        <SessionJournalView date={journalDate} today={today} onDateChange={d => { setJournalDate(d); if (!nbEditingId) setNbForm(emptyEntry(d)); }} saved={sessionJournals.find(j => j.journal_date === journalDate) ?? null}
          yesterdayLesson={lessonBefore(journalDate)} weekCommitment={commitmentFor(journalDate)} facts={dayFacts(journalDate)} baseMaxLoss={Math.abs(baseLimit)} baseMaxTrades={baseTradeCap}
          saving={saving} onSave={saveJournal} history={sessionJournals} pnlFor={pnlFor} tab={journalTab} onTabChange={setJournalTab}
          duringCount={entries.filter(e => e.entry_date === journalDate).length} lastSession={lastSessionBefore(journalDate)}
          duringContent={<>
        <form className="nb-form" onSubmit={submitNotebook}>
          <div className="nb-row"><label>Time<input type="time" value={nbForm.entry_time} onChange={e => setNbForm({ ...nbForm, entry_time: e.target.value })}/></label></div>
          <div className="nb-moods" role="radiogroup" aria-label="Mood">{MOODS.map(m => <button type="button" key={m.value} role="radio" aria-checked={nbForm.mood === m.value} className={`nb-mood ${nbForm.mood === m.value ? 'selected' : ''}`} onClick={() => setNbForm({ ...nbForm, mood: m.value })}><span>{m.face}</span>{m.label}</button>)}</div>
          <div className="nb-tags">{usedTags.map(t => <button type="button" key={t} className={`nb-tag ${nbForm.tags.includes(t) ? 'selected' : ''}`} aria-pressed={nbForm.tags.includes(t)} onClick={() => setNbForm({ ...nbForm, tags: nbForm.tags.includes(t) ? nbForm.tags.filter(x => x !== t) : [...nbForm.tags, t] })}>{t}</button>)}</div>
          <label>Your own tags (optional, separate with commas)<input value={nbForm.custom} onChange={e => setNbForm({ ...nbForm, custom: e.target.value })} placeholder="e.g. Work deadline, Skipped breakfast"/></label>
          <label>What are you feeling? What is going on?<textarea rows={4} value={nbForm.body} onChange={e => setNbForm({ ...nbForm, body: e.target.value })} placeholder="Write it the way it is. e.g. Took a loss at 9:40 and wanted it back straight away. Hands shaking. Went back in three times."/></label>
          <div className="button-row"><button className="button primary" disabled={saving}>{saving ? 'Saving…' : nbEditingId ? 'Update entry' : 'Save note'}</button>{nbEditingId && <button type="button" className="button secondary" onClick={() => { setNbEditingId(null); setNbForm(emptyEntry()); }}>Cancel edit</button>}</div>
        </form>
        {entries.filter(e => e.entry_date === journalDate).length === 0 ? <p className="muted tiny">No notes for this day yet.</p> : <div className="nb-list">{entries.filter(e => e.entry_date === journalDate).sort((a, b) => (a.entry_time ?? '').localeCompare(b.entry_time ?? '')).map(e => <EntryCard key={e.id} entry={e} onEdit={() => editEntry(e)} onDelete={() => deleteEntry(e)} />)}</div>}
          </>} />
      </section></div>}
      {view === 'weekly' && <div id="weekly" className="view"><h1 className="view-title">Weekly review</h1><section className="panel">
        <WeeklyReviewView weekStart={reviewWeek} thisWeek={weekStartOf(today)} onWeekChange={setReviewWeek} saved={weeklyReviews.find(w => w.week_start === reviewWeek) ?? null}
          stats={weekStats(reviewWeek, sessionJournals, journalTrades)} lastCommitment={commitmentFor(reviewWeek)} saving={saving} onSave={saveWeekly} history={weeklyReviews} />
      </section></div>}
      {view === 'archive' && <div id="archive" className="view"><h1 className="view-title">Journal archive</h1><section className="panel">
        <p className="muted tiny">Every day you traded or wrote, newest first: your check-in, notes during the day and post-session review together. {seasonStart && `Days before your fresh start (${seasonStart}) are kept here too.`}</p>
        <JournalArchive days={archiveDays} weekly={weeklyReviews} seasonStart={seasonStart} onOpen={d => openJournal(d, 'pre')} />
      </section>
      <section className="panel"><h2 className="view-subtitle">Insights from your journal</h2>
        <ReportTable title="What your check-ins say about your trading" rows={readiness} note="Trading days grouped by what you wrote that morning and after the session. A day can be in several groups. Groups with fewer than 3 days are low sample: these are patterns, not proof." />
        <h3 className="report-subtitle">What goes with your good and bad days</h3>
        <p className="muted tiny">Only days with both a notebook entry and at least one trade count. A day's mood is the average of that day's entries. Groups with fewer than {MIN_DAYS} days are marked low sample. These line up patterns from your history, they do not prove what caused what.</p>
        {nbDays.length === 0 ? <p className="muted tiny">Write in the notebook on days you trade and this fills in.</p> : <div className="report-grid"><NotebookTable title="By mood" rows={moodReport} /><NotebookTable title="By tag (worst days first)" rows={tagReport} showVs /></div>}
      </section></div>}
      {view === 'tilt' && <div id="tilt" className="view"><h1 className="view-title">Days to remember</h1><section className="panel tilt-panel"><div className="panel-heading"><div><p className="eyebrow">YOUR OWN WORST DAYS</p><h2>Days to remember</h2><p className="muted tiny">Your biggest losing days and what you wrote about them. Click a day to write how it felt. These are shown to you when the app tells you to stop.</p></div><span className="panel-icon">!</span></div>{rememberedDays.length === 0 ? <p className="muted">No losing days logged yet.</p> : <div className="tilt-list">{rememberedDays.map(d => <button type="button" key={d.day} className="tilt-row" onClick={() => openDay(d.day)}><span className="tilt-row-pnl negative-text">{money(d.pnl)}</span><span className="tilt-row-body"><strong>{longDate(d.day)} · {d.trades} {d.trades === 1 ? 'trade' : 'trades'}</strong>{d.notes.length ? d.notes.slice(0, 2).map((n, i) => <em key={i}>“{n}”</em>) : <span className="muted">Nothing written yet. Click to write what this day felt like.</span>}</span></button>)}</div>}<div className="account-summary-grid report-stats"><div className="account-stat"><span>Days you broke your limits</span><strong className={brokenDays.pnl < 0 ? 'negative-text' : ''}>{brokenDays.days}</strong><small>More than {tradeCap} trades, or lost more than {money(Math.abs(limit))}, judged by your current rules</small></div><div className="account-stat"><span>Result on those days</span><strong className={brokenDays.pnl >= 0 ? 'positive-text' : 'negative-text'}>{money(brokenDays.pnl)}</strong><small>{brokenDays.tradesOverCap} trades taken past your cap</small></div><div className="account-stat"><span>Trades taken after STOP / in cooldown</span><strong>{lockedTrades.length}</strong><small>Logged while the app said stop or wait</small></div><div className="account-stat"><span>Result of those trades</span><strong className={lockedPnl >= 0 ? 'positive-text' : 'negative-text'}>{money(lockedPnl)}</strong><small>What ignoring the screen has cost or made</small></div></div></section></div>}
      {view === 'risk' && <div id="risk" className="view"><h1 className="view-title">Risk guardrails</h1><section className="panel settings-panel"><div className="panel-heading"><div><p className="eyebrow">PRE-COMMITMENT</p><h2>Your risk guardrails</h2><p className="muted">Set your limits and goal for the day before you trade.</p></div><span className="panel-icon">⛨</span></div><form className="settings-form" onSubmit={saveSettings}><label>Maximum daily loss (CAD)<input type="number" min="1" step="1" value={dailyLimit} onChange={e => setDailyLimit(e.target.value)} required/></label><label>Maximum trades per day (1–{MAX_TRADES_ALLOWED})<input type="number" min="1" max={MAX_TRADES_ALLOWED} step="1" value={maxTrades} onChange={e => setMaxTrades(e.target.value)} required/></label><label>Normal size (lots)<input type="number" min="0.01" max="100" step="0.01" value={baseContracts} onChange={e => setBaseContracts(e.target.value)} required/></label><label>Daily goal<select value={goalMode} onChange={e => { const m = e.target.value as GoalMode; setGoalMode(m); if (m === 'percent' && !goalValue) setGoalValue(String(COMPOUND_PERCENT)); }}><option value="none">No daily goal</option><option value="amount">Fixed amount per day</option><option value="percent">Compounding: % of my balance</option></select></label>{goalMode !== 'none' && <label>{goalMode === 'percent' ? 'Daily goal (% of balance)' : 'Daily goal (CAD)'}<input type="number" min="0.01" max={goalMode === 'percent' ? 100 : undefined} step="0.01" value={goalValue} onChange={e => setGoalValue(e.target.value)} placeholder={goalMode === 'percent' ? 'e.g. 5' : 'e.g. 150'} required/></label>}<button className="button secondary" disabled={saving}>{saving ? 'Saving…' : 'Save my limits'}</button></form>{goalMode === 'percent' && Number(goalValue) > 10 && <p className="notice warning"><strong>That is a high daily goal.</strong> Compounding at {Number(goalValue)}% a day is very hard to sustain, and chasing a big target is a common reason people size up and break their rules. Most traders set a much smaller goal. It is your choice.</p>}<p className="tiny muted">Daily goal: choose none, a fixed amount you type in, or compounding (a percent of your live balance, so the goal grows as the account does). When you hit the goal, the session locks and the banner says DONE. Compounding is optional, and the percent is up to you.</p><p className="tiny muted">Size rules: after a loss your size can only go down (to half of normal, and never above the trade that just lost). {MAX_CONSECUTIVE_LOSSES} losses in a row, hitting your target, or giving back {Math.round(GIVE_BACK_FRACTION * 100)}% of the day&apos;s peak profit locks the session. A {COOLDOWN_MINUTES}-minute cooldown follows every loss.</p><p className="notice warning"><strong>Important:</strong> These are journal-side warnings and entry-form guardrails, not a broker-level lockout. They cannot prevent you from placing trades in your trading platform. For stronger protection, configure any available broker-side limits and stop live trading if you cannot reliably stop.</p></section></div>}
      {view === 'capital' && <div id="capital" className="view"><h1 className="view-title">Capital &amp; cash flow</h1><section className="panel fresh-panel"><div className="panel-heading"><div><p className="eyebrow">NEW SEASON</p><h2 className="fresh-title">Fresh start</h2><p className="muted tiny">Start counting from a clean slate, for example on January 1. From that date your equity, P&amp;L, stats, calendar, charts and trade history count from zero. <strong>Nothing is deleted:</strong> older days and every journal note stay in the Journal archive, and your worst days still appear on the STOP screen as reminders. You can undo it at any time.</p></div></div>
        {seasonStart ? <>{seasonStart > today && <p className="notice danger-text">Your fresh start is set to a future date ({longDate(seasonStart)}), so today&apos;s trades and deposits are hidden until then. To start from today, click Undo fresh start, pick today&apos;s date and start fresh again.</p>}<div className="fresh-on"><p>Counting from <strong>{longDate(seasonStart)}</strong>. {allTrades.length - trades.length} older {allTrades.length - trades.length === 1 ? 'trade is' : 'trades are'} kept in the archive{allCash.length - cashMovements.length > 0 ? `, and ${allCash.length - cashMovements.length} older ${allCash.length - cashMovements.length === 1 ? 'deposit/withdrawal is' : 'deposits/withdrawals are'} not counted` : ''}.</p><button type="button" className="button secondary" disabled={saving} onClick={() => { if (window.confirm('Remove the fresh start and count all your history again?')) void setFreshStart(null); }}>Undo fresh start</button></div>
        {needsOpeningBalance && <div className="fresh-form fresh-opening"><label>Opening balance on {longDate(seasonStart)}<input type="number" min="0" step="0.01" value={openingBalance} onChange={e => setOpeningBalance(e.target.value)} placeholder="Your broker balance before that day's first trade" /><small className="muted">No deposit is recorded since your fresh start, so equity starts at $0. Add your starting balance here.</small></label><button type="button" className="button primary" disabled={saving || !(Number(openingBalance) > 0)} onClick={() => void addOpeningBalance()}>Save opening balance</button></div>}
        {status && <p className="notice inline-status" role="status">{status}</p>}</>
        : <div className="fresh-form"><label>Start fresh from<input type="date" value={freshDate} onChange={e => setFreshDate(e.target.value)} /></label><label>Account balance on that day (optional)<input type="number" min="0" step="0.01" value={openingBalance} onChange={e => setOpeningBalance(e.target.value)} placeholder="e.g. 10000" /><small className="muted">Recorded as an opening deposit so your equity starts right.</small></label><button type="button" className="button primary" disabled={saving || !freshDate} onClick={() => void setFreshStart(freshDate)}>Start fresh from this date</button></div>}
      </section><section className="account-summary panel"><div className="panel-heading"><div><p className="eyebrow">ACCOUNT PERFORMANCE</p><h2>Capital & cash flow</h2></div></div><div className="account-summary-grid"><div className="account-stat"><span>Trading P&amp;L</span><strong className={totalPnl >= 0 ? 'positive-text' : 'negative-text'}>{money(totalPnl)}</strong><small>Sum of logged trade results</small></div><div className="account-stat"><span>Total deposited</span><strong>{money(totalDeposited)}</strong><small>All recorded deposits</small></div><div className="account-stat"><span>Total withdrawn</span><strong>{money(totalWithdrawn)}</strong><small>All recorded withdrawals</small></div><div className="account-stat"><span>Deposited after red days</span><strong className={depositedAfterLoss > 0 ? 'negative-text' : ''}>{money(depositedAfterLoss)}</strong><small>{depositsAfterLossCount} {depositsAfterLossCount === 1 ? 'deposit' : 'deposits'} made on a losing day</small></div><div className="account-stat"><span>Net contributions</span><strong>{money(netContributions)}</strong><small>Deposits minus withdrawals</small></div><div className="account-stat"><span>Current account equity</span><strong>{money(equityValue)}</strong><small>Deposits − withdrawals + logged trades</small></div><div className="account-stat"><span>Net result vs. capital</span><strong className={netResultVsCapital >= 0 ? 'positive-text' : 'negative-text'}>{money(netResultVsCapital)}</strong><small>Equity minus net contributions (your trading P&amp;L)</small></div></div><p className="tiny muted">Equity is calculated for you: deposits, minus withdrawals, plus every logged trade. It matches your broker balance as long as every trade and cash movement is logged (importing your trade report fills the gaps).</p></section></div>}
      {view === 'cash' && <div id="cash" className="view"><h1 className="view-title">Deposits &amp; withdrawals</h1><section className="panel cash-panel"><div className="panel-heading"><div><p className="eyebrow">ACCOUNT ACTIVITY</p><h2>Deposits &amp; withdrawals</h2></div></div><form className="cash-form" onSubmit={saveCashMovement}><label>Type<select value={cashForm.movement_type} onChange={e => setCashForm({ ...cashForm, movement_type: e.target.value as 'deposit' | 'withdrawal' })}><option value="deposit">Deposit</option><option value="withdrawal">Withdrawal</option></select></label><label>Date<input type="date" value={cashForm.movement_date} onChange={e => setCashForm({ ...cashForm, movement_date: e.target.value })} required /></label><label>Amount (CAD)<input type="number" min="0.01" step="0.01" value={cashForm.amount} onChange={e => setCashForm({ ...cashForm, amount: e.target.value })} placeholder="0.00" required /></label><label>Notes (optional)<input value={cashForm.notes} onChange={e => setCashForm({ ...cashForm, notes: e.target.value })} placeholder="e.g. monthly funding" /></label>{seasonStart && cashForm.movement_date < seasonStart && <p className="notice danger-text wide">This date is before your fresh start ({longDate(seasonStart)}), so it would not be counted. Pick {longDate(seasonStart)} or later.</p>}{isOpeningDeposit && <p className="notice wide">This first deposit since your fresh start will be saved as your <strong>opening balance</strong>.</p>}{cashEditingId && <p className="notice wide">Editing a {cashForm.movement_type}. Change it and press Save changes.</p>}{!cashEditingId && redDayDeposit && <div className="notice danger-text wide"><strong>Pause. Today is {money(todayPnl)}.</strong> Money added to chase back a losing day is the pattern this app is here to break. Money in the account does not change the market, and the bills still need paying. Walk away for {COOLDOWN_MINUTES} minutes before depositing.<label className="check-label"><input type="checkbox" checked={depositAck} onChange={e => setDepositAck(e.target.checked)} /> I understand this will be logged as a deposit after a losing day</label></div>}<div className="button-row"><button className="button primary" disabled={saving}>{saving ? 'Saving…' : cashEditingId ? 'Save changes' : 'Add movement'}</button>{cashEditingId && <button type="button" className="button secondary" onClick={() => { setCashEditingId(null); setCashForm({ movement_date: todayLocal(), movement_type: 'deposit', amount: '', notes: '' }); }}>Cancel</button>}</div>{status && <p className="notice wide inline-status" role="status">{status}</p>}</form><div className="cash-table-wrap"><table><thead><tr><th>Date</th><th>Type</th><th>Amount</th><th>Notes</th><th>Actions</th></tr></thead><tbody>{cashMovements.length ? cashMovements.map(m => <tr key={m.id}><td>{dateLabel(m.movement_date)}</td><td>{m.movement_type === 'deposit' ? 'Deposit' : 'Withdrawal'}</td><td className={m.movement_type === 'deposit' ? 'positive-text' : 'negative-text'}>{m.movement_type === 'deposit' ? '+' : '−'}{money(Number(m.amount))}</td><td>{m.notes || '—'}{m.after_loss_day && <span className="low-sample">after a red day</span>}</td><td className="cash-actions"><button type="button" className="text-button" onClick={() => editCashMovement(m)}>Edit</button><button type="button" className="text-button" disabled={saving} onClick={() => deleteCashMovement(m)}>Delete</button></td></tr>) : <tr><td colSpan={5} className="muted">No deposits or withdrawals recorded yet.</td></tr>}</tbody></table></div></section></div>}
      {view === 'overview' && <div id="overview" className="view"><h1 className="view-title">Overview stats</h1><section className="metric-grid"><Metric label="Net P&L · all logged trades" value={money(totalPnl)} tone={totalPnl >= 0 ? 'positive' : 'negative'} note={`${trades.length} trades recorded`}/><Metric label="Green / red days" value={`${winDays} / ${redDays}`} note="Days with a non-zero net result"/><Metric label="Average winning trade" value={money(avgWin)} tone="positive" note={`${wins.length} winning trades`}/><Metric label="Average losing trade" value={money(avgLoss)} tone="negative" note={`${losses.length} losing trades`}/></section></div>}
      {view === 'analysis' && <div id="analysis" className="view"><h1 className="view-title">Behavior analysis</h1><section className="analysis-grid"><div className="panel"><div className="panel-heading"><div><p className="eyebrow">PROCESS OVER P&L</p><h2>Rule-following breakdown</h2></div><span className="panel-icon">⌁</span></div><div className="comparison"><div className="comparison-row"><div><span className="legend-dot gold"/> <span>Compliant trades</span></div><strong className={compliantPnl >= 0 ? 'positive-text' : 'negative-text'}>{money(compliantPnl)}</strong></div><div className="bar-track"><div className="bar-fill gold-fill" style={{ width: `${trades.length ? compliantTrades.length / trades.length * 100 : 0}%` }}/></div>{unreviewedCount > 0 && <p className="muted tiny">{unreviewedCount} imported {unreviewedCount === 1 ? 'trade' : 'trades'} not reviewed yet {unreviewedCount === 1 ? 'is' : 'are'} not counted here.</p>}<p className="muted tiny">{compliantTrades.length} trades where setup was valid and confirmation was respected</p><div className="comparison-row"><div><span className="legend-dot red"/> <span>Rule-breaking trades</span></div><strong className={ruleBreakPnl >= 0 ? 'positive-text' : 'negative-text'}>{money(ruleBreakPnl)}</strong></div><div className="bar-track"><div className="bar-fill red-fill" style={{ width: `${trades.length ? ruleBreakTrades.length / trades.length * 100 : 0}%` }}/></div><p className="muted tiny">{ruleBreakTrades.length} trades with an invalid setup, missing confirmation, oversized entry, or taken after STOP / in cooldown</p></div><div className="insight-box"><span className="insight-star">✦</span><p>{trades.length ? `You have logged ${trades.length} trades. Keep logging every trade so we can compare compliant execution with impulsive entries over time.` : 'Your first goal is to build a complete record. Log wins, losses, and rule-breaking trades—not just the memorable ones.'}</p></div></div>
      <div className="panel"><div className="panel-heading"><div><p className="eyebrow">BEHAVIORAL SIGNALS</p><h2>What may be costing you</h2></div><span className="panel-icon">◎</span></div><div className="signal-list"><Signal label="FOMO / early entry" value={reviewedTrades.filter(t => t.emotion === 'FOMO' || !t.confirmation_waited).length} total={reviewedTrades.length} color="red"/><Signal label="Invalid setup" value={reviewedTrades.filter(t => !t.setup_valid).length} total={reviewedTrades.length} color="gold"/><Signal label="Oversized trades" value={reviewedTrades.filter(t => t.size_rule_broken).length} total={reviewedTrades.length} color="red"/><Signal label="Recovery / revenge" value={reviewedTrades.filter(t => t.emotion === 'Revenge / recovery').length} total={reviewedTrades.length} color="red"/><Signal label={`Trades beyond your cap of ${tradeCap}`} value={reviewedTrades.filter(t => { const sameDay = trades.filter(x => x.trade_date === t.trade_date).sort(byTradeOrder); return sameDay.findIndex(x => x.id === t.id) >= tradeCap; }).length} total={reviewedTrades.length} color="red"/><Signal label="Taken after STOP / in cooldown" value={lockedTrades.length} total={trades.length} color="red"/></div>{unreviewedCount > 0 && <p className="notice warning">{unreviewedCount} imported {unreviewedCount === 1 ? 'trade is' : 'trades are'} not reviewed yet and {unreviewedCount === 1 ? 'is' : 'are'} left out of these numbers. <button type="button" className="text-button" onClick={() => { setFilter('review'); setView('journal'); }}>Review them</button></p>}<p className="tiny muted signal-foot">These are descriptive counts, not diagnoses or proof of causation. More complete logging improves the analysis.</p></div></section></div>}
      {view === 'patterns' && <div id="patterns" className="view"><h1 className="view-title">Pattern reports</h1><section className="panel patterns-panel"><div className="panel-heading"><div><p className="eyebrow">WHEN AND WHY IT GOES WRONG</p><h2>Pattern reports</h2><p className="muted tiny">Built from your logged trades. Rows with fewer than {MIN_SAMPLE} trades are marked low sample: treat them as a hint, not a rule.</p></div><span className="panel-icon">◔</span></div>{trades.length === 0 ? <p className="muted">Log some trades and your patterns will show up here.</p> : <><div className="report-grid"><BucketTable title="By time of day" rows={hourReport.buckets} note={hourReport.untimed > 0 ? `${hourReport.untimed} ${hourReport.untimed === 1 ? 'trade has' : 'trades have'} no time and ${hourReport.untimed === 1 ? 'is' : 'are'} left out.` : undefined} /><BucketTable title="By trade number in the day" rows={tradeNumberReport} /></div><h3 className="report-subtitle">How long you hold trades</h3>{holdReport.buckets.length === 0 ? <p className="muted tiny">Log an exit date and time on your trades to see how holding time affects your results.</p> : <><div className="report-grid"><BucketTable title="By time held" rows={holdReport.buckets} note={holdReport.missing > 0 ? `${holdReport.missing} ${holdReport.missing === 1 ? 'trade has' : 'trades have'} no exit logged and ${holdReport.missing === 1 ? 'is' : 'are'} left out.` : undefined} /><HoldCompareCard winners={holdCompare.winners} losers={holdCompare.losers} /></div></>}<h3 className="report-subtitle">After a green day vs after a red day</h3><div className="report-grid"><DayAfterCard group={dayAfterReport.afterGreen} /><DayAfterCard group={dayAfterReport.afterRed} /></div><p className="tiny muted signal-foot">{dayAfterReport.afterGreen.days >= MIN_SAMPLE && dayAfterReport.afterRed.days >= MIN_SAMPLE ? (dayAfterReport.afterGreen.avgDayPnl < dayAfterReport.afterRed.avgDayPnl ? 'Your average day after a green day is lower than after a red day. That fits the pattern of giving wins back, but it is a description of your history, not proof of why.' : 'Your average day after a green day is not lower than after a red day so far.') : `Needs at least ${MIN_SAMPLE} days in each group before this comparison means much.`} A flat day counts as neither.</p></>}</section></div>}
      {view === 'journal' && <div id="journal" className="view"><h1 className="view-title">Trade history</h1><section className="panel journal-panel"><div className="panel-heading journal-heading"><div><p className="eyebrow">YOUR RECORD</p><h2>Trade history</h2></div><div className="journal-actions"><label className="button secondary export-button import-button">Import trades<input type="file" accept=".csv,.txt,text/csv" onChange={chooseImportFile} hidden/></label><button className="button secondary export-button" onClick={exportCSV} disabled={trades.length === 0}>Export CSV</button><div className="filter-tabs"><button className={filter === 'all' ? 'selected' : ''} onClick={() => setFilter('all')}>All</button><button className={filter === 'compliant' ? 'selected' : ''} onClick={() => setFilter('compliant')}>Compliant</button><button className={filter === 'rulebreak' ? 'selected' : ''} onClick={() => setFilter('rulebreak')}>Rule breaks</button>{unreviewedCount > 0 && <button className={filter === 'review' ? 'selected' : ''} onClick={() => setFilter('review')}>Needs review ({unreviewedCount})</button>}</div></div></div>{loading ? <p className="muted">Loading trades…</p> : shownTrades.length === 0 ? <div className="empty-state"><div className="empty-icon">▤</div><h3>No trades here yet</h3><p>Once you log trades, this table will help you identify patterns.</p></div> : <div className="table-wrap"><table><thead><tr><th>Date</th><th>Time</th><th>Exit</th><th>Held</th><th>Symbol</th><th>Direction</th><th>Lots</th><th>P&L</th><th>Emotion</th><th>Execution</th><th>Notes</th><th>Actions</th></tr></thead><tbody>{shownTrades.map(t => <tr key={t.id}><td>{dateLabel(t.trade_date)}</td><td>{t.trade_time ? t.trade_time.slice(0, 5) : '—'}</td><td>{t.exit_date ? `${dateLabel(t.exit_date)}${t.exit_time ? ' ' + t.exit_time.slice(0, 5) : ''}` : '—'}</td><td>{holdLabel(t)}</td><td className="symbol-cell">{t.symbol}</td><td>{t.direction}</td><td>{t.contracts != null ? lots(Number(t.contracts)) : '—'}</td><td className={Number(t.pnl) >= 0 ? 'positive-text' : 'negative-text'}>{money(Number(t.pnl))}</td><td><span className={`emotion-chip ${t.emotion === 'FOMO' || t.emotion === 'Revenge / recovery' ? 'emotion-risk' : ''}`}>{t.emotion}</span></td><td><span className={`execution-pill ${needsReview(t) ? 'execution-review' : compliant(t) ? 'execution-good' : 'execution-bad'}`}>{needsReview(t) ? 'Needs review' : compliant(t) ? 'Followed' : t.broke_lock === 'stop' ? 'After STOP' : t.broke_lock === 'cooldown' ? 'In cooldown' : t.broke_lock === 'after-target' ? 'After done' : t.size_rule_broken && t.setup_valid && t.confirmation_waited ? 'Oversized' : 'Rule break'}</span></td><td className="notes-cell" title={t.notes}>{t.notes || '—'}</td><td><button type="button" className="button secondary" onClick={() => editTrade(t)}>{needsReview(t) ? 'Review' : 'Edit'}</button> <button type="button" className="button secondary" disabled={saving} onClick={() => deleteTrade(t)}>Delete</button></td></tr>)}</tbody></table></div>}</section></div>}
      <footer className="footer-note">TRADE DISCIPLINE <span>·</span> Process first. Risk always.</footer>
    </section>
  </main>;
}

function Metric({ label, value, tone, note }: { label: string; value: string; tone?: 'positive' | 'negative'; note: string }) {
  return <div className="metric-card"><p>{label}</p><strong className={tone === 'positive' ? 'positive-text' : tone === 'negative' ? 'negative-text' : ''}>{value}</strong><span>{note}</span></div>;
}
function Signal({ label, value, total, color }: { label: string; value: number; total: number; color: 'red' | 'gold' }) {
  return <div className="signal"><div className="signal-top"><span>{label}</span><strong>{value}</strong></div><div className="bar-track"><div className={`bar-fill ${color === 'red' ? 'red-fill' : 'gold-fill'}`} style={{ width: `${total ? Math.min(100, value / total * 100) : 0}%` }}/></div></div>;
}

function BucketTable({ title, rows, note }: { title: string; rows: Bucket[]; note?: string }) {
  const solid = rows.filter(r => r.trades >= MIN_SAMPLE);
  const best = solid.length > 1 ? solid.reduce((a, b) => (b.avg > a.avg ? b : a)) : null;
  const worst = solid.length > 1 ? solid.reduce((a, b) => (b.avg < a.avg ? b : a)) : null;
  return <div className="report-block"><h3 className="report-subtitle">{title}</h3>{rows.length === 0 ? <p className="muted tiny">Nothing to show yet.</p> : <div className="table-wrap"><table className="report-table"><thead><tr><th>Group</th><th>Trades</th><th>Win rate</th><th>Avg / trade</th><th>Total</th></tr></thead><tbody>{rows.map(r => <tr key={r.label}><td>{r.label}{r.trades < MIN_SAMPLE && <span className="low-sample">low sample</span>}</td><td>{r.trades}</td><td>{Math.round(r.winRate)}%</td><td className={r.avg >= 0 ? 'positive-text' : 'negative-text'}>{money(r.avg)}</td><td className={r.pnl >= 0 ? 'positive-text' : 'negative-text'}>{money(r.pnl)}</td></tr>)}</tbody></table></div>}<p className="tiny muted">{best && worst && best !== worst ? `Best so far: ${best.label} (${money(best.avg)} per trade). Weakest: ${worst.label} (${money(worst.avg)} per trade).` : rows.length ? `Needs at least ${MIN_SAMPLE} trades in two or more rows before it picks a best and a weakest.` : ''} {note}</p></div>;
}
function DayAfterCard({ group }: { group: DayGroup }) {
  return <div className="report-block"><h3 className="report-subtitle">{group.label}</h3>{group.days === 0 ? <p className="muted tiny">No days to compare yet.</p> : <div className="account-summary-grid report-stats"><div className="account-stat"><span>Days</span><strong>{group.days}</strong><small>{group.greenDays} finished green</small></div><div className="account-stat"><span>Avg day P&amp;L</span><strong className={group.avgDayPnl >= 0 ? 'positive-text' : 'negative-text'}>{money(group.avgDayPnl)}</strong><small>Total {money(group.totalPnl)}</small></div><div className="account-stat"><span>Avg trades / day</span><strong>{group.avgTrades.toFixed(1)}</strong><small>{group.days < MIN_SAMPLE ? 'low sample' : 'enough days to compare'}</small></div></div>}</div>;
}

function HoldCompareCard({ winners, losers }: { winners: HoldSummary; losers: HoldSummary }) {
  const enough = winners.n >= MIN_SAMPLE && losers.n >= MIN_SAMPLE;
  let verdict = `Needs at least ${MIN_SAMPLE} winning and ${MIN_SAMPLE} losing trades with an exit logged before this means much.`;
  if (enough) {
    if (losers.avgMinutes > winners.avgMinutes * 1.25) verdict = `You hold losing trades longer than winning ones (${formatMinutes(losers.avgMinutes)} vs ${formatMinutes(winners.avgMinutes)} on average). Holding losers while cutting winners short is a common pattern. This describes your history, not why it happens.`;
    else if (winners.avgMinutes > losers.avgMinutes * 1.25) verdict = `You hold winning trades longer than losing ones (${formatMinutes(winners.avgMinutes)} vs ${formatMinutes(losers.avgMinutes)} on average), so you are cutting losers faster than winners. That is generally considered a good habit.`;
    else verdict = `You hold winners and losers for about the same time (${formatMinutes(winners.avgMinutes)} vs ${formatMinutes(losers.avgMinutes)} on average).`;
  }
  return <div className="report-block"><h3 className="report-subtitle">Winners vs losers: time held</h3><div className="account-summary-grid report-stats"><div className="account-stat"><span>Winning trades</span><strong className="positive-text">{winners.n ? formatMinutes(winners.avgMinutes) : '—'}</strong><small>{winners.n} trades · median {winners.n ? formatMinutes(winners.medianMinutes) : '—'}</small></div><div className="account-stat"><span>Losing trades</span><strong className="negative-text">{losers.n ? formatMinutes(losers.avgMinutes) : '—'}</strong><small>{losers.n} trades · median {losers.n ? formatMinutes(losers.medianMinutes) : '—'}</small></div></div><p className="tiny muted">{verdict}</p></div>;
}

type Remembered = DayResult & { notes: string[] };
type TiltProps = {
  mode: 'stop' | 'wait' | 'target' | 'green'; reasons: string[]; selfStopped?: boolean; target?: number | null;
  giveBacks?: (GiveBack & { notes: string[] })[]; whileGreen?: { trades: number; pnl: number; days: number }; onLockIn?: () => void; todayPnl: number; todayCount: number; minutesLeft: number; maxSize: string;
  remembered: Remembered[]; broken: { days: number; pnl: number; tradesOverCap: number }; saving: boolean;
  onSaveNote: (text: string, mood: number) => Promise<boolean>; onClose: () => void;
};

/** Full-screen takeover. STOP: huge red, your worst days in your own words, type a phrase to close. WAIT: the cooldown after a loss. */
function TiltScreen({ mode, reasons, todayPnl, todayCount, minutesLeft, maxSize, remembered, broken, saving, onSaveNote, onClose, selfStopped, target, giveBacks = [], whileGreen, onLockIn }: TiltProps) {
  const [typed, setTyped] = useState('');
  const [note, setNote] = useState('');
  const [mood, setMood] = useState(mode === 'stop' ? 1 : mode === 'wait' ? 2 : 4);
  const [saved, setSaved] = useState(false);
  const stop = mode === 'stop';
  const upToday = todayPnl > 0;
  // A STOP on a green day (trade cap, give-back rule) is about keeping the profit, so it gets the green-day reminders.
  const greenish = mode === 'target' || mode === 'green' || (stop && upToday);
  const needsPhrase = mode === 'stop' || mode === 'target';
  const kicker = { stop: 'Your own rules say', wait: 'You just took a loss', target: selfStopped ? 'You locked in a green day' : 'You hit your daily target', green: 'You are green on the day' }[mode];
  const huge = { stop: <>STOP<br/>TRADING</>, wait: <>WALK<br/>AWAY</>, target: <>{selfStopped ? 'LOCKED IN' : 'TARGET HIT'}<br/>STOP NOW</>, green: <>LOCK<br/>IT IN</> }[mode];
  const line = {
    stop: todayCount === 0
      ? 'This morning, with a clear head, you decided not to trade today. Keep that promise to yourself. Close the platform and come back tomorrow.'
      : upToday
      ? 'You are up today, and your rules still say stop. The next trade cannot make this a better day, only a worse one. Walk away green.'
      : 'The next trade will not win it back. Going back in, again and again, is how a bad day turns into one of the days below.',
    wait: `This is the moment tilt starts. Stand up and leave the screen. When the timer ends, your max size is ${maxSize}.`,
    target: 'The money is only yours if you keep it. Nothing in your plan asks for another trade today. Close the platform while this is still a winning day.',
    green: `Stopping now makes today a winning day. Every trade from here puts today's profit at risk${target ? `, and your target is ${money(target)}` : ''}. If you do keep going, it is your A+ setup only, max ${maxSize}.`,
  }[mode];
  return <div className={`tilt-screen tilt-${mode}`} role="alertdialog" aria-modal="true" aria-labelledby="tilt-title">
    <div className="tilt-inner">
      <p className="tilt-kicker">{kicker}</p>
      <h1 id="tilt-title" className="tilt-huge">{huge}</h1>
      {stop && <p className="tilt-reasons">{reasons.join(' · ')}</p>}
      {mode === 'wait' && <p className="tilt-countdown"><strong>{minutesLeft}</strong> min cooldown left</p>}
      <p className="tilt-today">Today: <strong className={todayPnl >= 0 ? 'positive-text' : 'negative-text'}>{todayPnl > 0 ? '+' : ''}{money(todayPnl)}</strong> over {todayCount} {todayCount === 1 ? 'trade' : 'trades'}</p>
      <p className="tilt-line">{line}</p>

      {greenish && giveBacks.length > 0 && <section className="tilt-memory">
        <h2>Days you were up and gave it back</h2>
        {giveBacks.map(d => <div key={d.day} className="tilt-day">
          <div className="tilt-day-pnl giveback"><span className="positive-text">+{money(d.peak)}</span><span className="tilt-arrow">↓</span><span className={d.close >= 0 ? 'positive-text' : 'negative-text'}>{money(d.close)}</span></div>
          <div className="tilt-day-body">
            <strong>{longDate(d.day)} · up {money(d.peak)} at best, finished {money(d.close)} after {d.trades} trades</strong>
            {d.notes.length ? d.notes.slice(0, 2).map((n, i) => <blockquote key={i}>“{n}”</blockquote>) : <p className="muted">You did not write about this day. Open it on the calendar and write what it felt like.</p>}
          </div>
        </div>)}
      </section>}
      {greenish && whileGreen && whileGreen.trades > 0 && <p className="tilt-cost">In the past, you took <strong>{whileGreen.trades} trades</strong> while you were already green on the day ({whileGreen.days} days). Together they made <strong className={whileGreen.pnl >= 0 ? 'positive-text' : 'negative-text'}>{whileGreen.pnl >= 0 ? '+' : ''}{money(whileGreen.pnl)}</strong>.{whileGreen.pnl < 0 ? ' Trading on after going green has cost you money.' : ''}</p>}

      {remembered.length > 0 && (!greenish || giveBacks.length === 0) && <section className="tilt-memory">
        <h2>Remember how these days felt</h2>
        {remembered.map(d => <div key={d.day} className="tilt-day">
          <div className="tilt-day-pnl">{money(d.pnl)}</div>
          <div className="tilt-day-body">
            <strong>{longDate(d.day)} · {d.trades} {d.trades === 1 ? 'trade' : 'trades'}</strong>
            {d.notes.length ? d.notes.slice(0, 2).map((n, i) => <blockquote key={i}>“{n}”</blockquote>) : <p className="muted">You did not write about this day. Open it on the calendar and write what it felt like.</p>}
          </div>
        </div>)}
      </section>}

      {stop && broken.days > 0 && <p className="tilt-cost">By your current rules, you have broken your limits on <strong>{broken.days} {broken.days === 1 ? 'day' : 'days'}</strong>. Those days add up to <strong className={broken.pnl >= 0 ? 'positive-text' : 'negative-text'}>{money(broken.pnl)}</strong>.</p>}

      <section className="tilt-write">
        <h2>{greenish ? 'Write how it feels to stop while you are up' : 'Write how this feels right now'}</h2>
        <p className="muted">{greenish ? 'It goes into your notebook, so you can see how good days that you stopped on time compare with the ones you kept going.' : 'It goes into your notebook. You will read these words here the next time you are about to go back in.'}</p>
        <div className="nb-moods compact">{MOODS.map(m => <button type="button" key={m.value} className={`nb-mood ${mood === m.value ? 'selected' : ''}`} aria-pressed={mood === m.value} onClick={() => setMood(m.value)}><span>{m.face}</span>{m.label}</button>)}</div>
        <textarea rows={4} value={note} onChange={e => { setNote(e.target.value); setSaved(false); }} placeholder="How does your stomach feel? What did you tell yourself before each trade? What will this cost you outside trading?" />
        <button type="button" className="button secondary" disabled={saving || !note.trim()} onClick={async () => { if (await onSaveNote(note, mood)) { setNote(''); setSaved(true); } }}>{saving ? 'Saving…' : 'Save to my notebook'}</button>{saved && <span className="tilt-saved">Saved.</span>}
      </section>

      <section className="tilt-close">
        {needsPhrase ? <>
          <label>To close this screen, type <strong>{STOP_PHRASE}</strong><input value={typed} onChange={e => setTyped(e.target.value)} autoComplete="off" spellCheck={false} placeholder={STOP_PHRASE} /></label>
          <button type="button" className="button primary" disabled={!phraseMatches(typed)} onClick={onClose}>{stop ? 'I am closing the platform' : 'I am keeping my green day'}</button>
          <p className="tiny muted">This screen comes back in {STOP_RESHOW_MINUTES} minutes and every time you open the app today. A trade you log for today after this is marked as taken after you were done. It cannot close your broker platform. Only you can.</p>
        </> : mode === 'green' ? <>
          <button type="button" className="button primary" onClick={onLockIn}>Lock in my green day. I am done.</button>
          <button type="button" className="button secondary tilt-secondary" onClick={onClose}>Keep trading, A+ setups only</button>
          <p className="tiny muted">Locking in counts as done for today: the app switches to DONE, and any trade you log after that is marked. This pop-up comes back after every winning trade while you are green.</p>
        </> : <>
          <button type="button" className="button primary" onClick={onClose}>I am stepping away</button>
          <p className="tiny muted">Any trade you log for today during the cooldown is marked as taken in cooldown.</p>
        </>}
      </section>
    </div>
  </div>;
}

function EntryCard({ entry, dayPnl, onEdit, onDelete }: { entry: NotebookRow; dayPnl?: number | null; onEdit: () => void; onDelete: () => void }) {
  const m = moodInfo(entry.mood);
  return <div className={`nb-entry mood-${m.value}`}>
    <div className="nb-entry-face" title={m.label}>{m.face}</div>
    <div className="nb-entry-body">
      <div className="nb-entry-meta"><strong>{longDate(entry.entry_date)}{entry.entry_time ? ` · ${entry.entry_time.slice(0, 5)}` : ''}</strong>{dayPnl != null && <span className={dayPnl >= 0 ? 'positive-text' : 'negative-text'}>Day {money(dayPnl)}</span>}</div>
      {entry.body && <p>{entry.body}</p>}
      {(entry.tags ?? []).length > 0 && <div className="nb-entry-tags">{(entry.tags ?? []).map(t => <span key={t}>{t}</span>)}</div>}
    </div>
    <div className="nb-entry-actions"><button type="button" className="text-button" onClick={onEdit}>Edit</button><button type="button" className="text-button" onClick={onDelete}>Delete</button></div>
  </div>;
}

function NotebookTable({ title, rows, showVs }: { title: string; rows: (MoodRow | TagRow)[]; showVs?: boolean }) {
  return <div className="report-block"><h3 className="report-subtitle">{title}</h3>{rows.length === 0 ? <p className="muted tiny">Nothing to show yet.</p> : <div className="table-wrap"><table className="report-table"><thead><tr><th>Group</th><th>Days</th><th>Avg day</th>{showVs && <th>vs other days</th>}<th>Trades / day</th><th>Rule breaks</th></tr></thead><tbody>{rows.map(r => <tr key={r.label}><td>{r.label}{r.days < MIN_DAYS && <span className="low-sample">low sample</span>}</td><td>{r.days}</td><td className={r.avgDayPnl >= 0 ? 'positive-text' : 'negative-text'}>{money(r.avgDayPnl)}</td>{showVs && <td className={(r as TagRow).vsOthers >= 0 ? 'positive-text' : 'negative-text'}>{(r as TagRow).vsOthers >= 0 ? '+' : ''}{money((r as TagRow).vsOthers)}</td>}<td>{r.avgTrades.toFixed(1)}</td><td>{Math.round(r.ruleBreakRate)}%</td></tr>)}</tbody></table></div>}</div>;
}gRow } from './notebook';
import { brokenLimitDays, DayPath, DayResult, GiveBack, greenGiveBacks, tradesWhileGreen, phraseMatches, STOP_PHRASE, worstDays } from './tilt';
import { afterGreenVsRed, byHoldTime, byHour, byTradeNumber, formatMinutes, holdWinnersVsLosers, Bucket, DayGroup, HoldSummary, MIN_SAMPLE } from './patterns';

type Trade = {
  id: string; user_id: string; trade_date: string; trade_time?: string | null; exit_date?: string | null; exit_time?: string | null; symbol: string; direction: 'Long' | 'Short';
  pnl: number; setup_valid: boolean; confirmation_waited: boolean; emotion: string; notes: string;
  contracts?: number | null; size_rule_broken?: boolean | null;
  reviewed?: boolean | null;   // false for imported trades you have not gone through yet
  broke_lock?: string | null; // set when the trade was logged while the session said STOP or WAIT
  created_at: string;
};
type GoalMode = 'none' | 'amount' | 'percent';
type Profile = { id: string; daily_loss_limit: number; max_trades: number; current_equity?: number; base_contracts?: number; goal_mode?: GoalMode; goal_value?: number; fresh_start_date?: string | null };
type CashMovement = { id: string; user_id: string; movement_date: string; movement_type: 'deposit' | 'withdrawal'; amount: number; notes: string; after_loss_day?: boolean | null; created_at: string };

// Capital-protection rules. Change these numbers to tune the guard.
const MAX_CONSECUTIVE_LOSSES = 2;   // stop for the day after this many losses in a row
const COOLDOWN_MINUTES = 30;        // mandatory pause after every losing trade
const GIVE_BACK_FRACTION = 0.5;     // stop if you give back this share of the day's peak profit
const COMPOUND_PERCENT = 30;        // percent offered as the starting suggestion when someone picks compounding
const MAX_TRADES_ALLOWED = 3;       // the daily trade cap can be set from 1 to this number
type NotebookRow = { id: string; user_id: string; entry_date: string; entry_time: string | null; mood: number; tags: string[] | null; body: string; created_at: string };
const emptyEntry = (day = todayLocal()) => ({ entry_date: day, entry_time: nowTime(), mood: 3, tags: [] as string[], custom: '', body: '' });
const STOP_RESHOW_MINUTES = 10;    // the STOP screen comes back this long after you close it
type ViewKey = 'home' | 'daily' | 'weekly' | 'archive' | 'tilt' | 'risk' | 'journal' | 'analysis' | 'patterns' | 'overview' | 'capital' | 'cash';
// The sidebar menu. 'group' starts a new heading. Today's plan only shows when a daily goal is set.
const VIEWS: { key: ViewKey; icon: string; label: string; group?: string }[] = [
  { key: 'home', icon: '◈', label: 'Dashboard', group: 'TODAY' },
  { key: 'daily', icon: '✎', label: 'Daily journal', group: 'JOURNAL' },
  { key: 'weekly', icon: '◫', label: 'Weekly review' },
  { key: 'archive', icon: '☰', label: 'Journal archive' },
  { key: 'tilt', icon: '!', label: 'Days to remember', group: 'MINDSET' },
  { key: 'journal', icon: '▤', label: 'Trade history', group: 'REVIEW' },
  { key: 'analysis', icon: '⌁', label: 'Behavior analysis' },
  { key: 'patterns', icon: '◔', label: 'Pattern reports' },
  { key: 'overview', icon: '▦', label: 'Overview stats' },
  { key: 'risk', icon: '⛨', label: 'Risk guardrails', group: 'ACCOUNT' },
  { key: 'capital', icon: '$', label: 'Capital & cash flow' },
  { key: 'cash', icon: '⇄', label: 'Deposits & withdrawals' },
];
type CompoundingDay = { id: string; user_id: string; trading_date: string; starting_balance: number; target_percent: number; closing_balance: number | null };

// Lot sizes show up to 2 decimals and drop trailing zeros (0.80 -> 0.8, 1.00 -> 1).
const lots = (n: number) => String(Number(Number(n).toFixed(2)));
const SIZE_TOLERANCE = 0.0001;
const money = (n: number) => new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 2 }).format(n);
const nowTime = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const longDate = (s: string) => new Date(`${s}T12:00:00`).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const dateLabel = (s: string) => new Date(`${s}T12:00:00`).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
// Chronological order within a day: by trade time first, then by when it was logged.
const byTradeOrder = (a: Trade, b: Trade) => (a.trade_time ?? '').localeCompare(b.trade_time ?? '') || a.created_at.localeCompare(b.created_at);
// When a trade happened, as a Date (falls back to the time it was logged).
const tradeMoment = (t: Trade) => (t.trade_time ? new Date(`${t.trade_date}T${t.trade_time.slice(0, 5)}:00`) : new Date(t.created_at));

// Supabase returns at most 1,000 rows per request, so read in pages until everything is loaded.
type DbError = { message: string } | null;
async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: DbError }>): Promise<{ data: T[]; error: DbError }> {
  const SIZE = 1000;
  const all: T[] = [];
  for (let from = 0; ; from += SIZE) {
    const { data, error } = await page(from, from + SIZE - 1);
    if (error) return { data: all, error };
    all.push(...((data ?? []) as T[]));
    if (!data || data.length < SIZE) return { data: all, error: null };
  }
}

// Columns added by later database updates. If the update has not been run yet, a write is retried without them
// so saving still works, and the app reminds you to run the update.
const OPTIONAL_COLUMNS = ['broke_lock', 'reviewed'];
async function writeWithFallback<R extends { error: DbError }>(row: Record<string, unknown>, write: (r: Record<string, unknown>) => PromiseLike<R>): Promise<R & { droppedColumn?: string }> {
  let current = row;
  let res = await write(current);
  let dropped: string | undefined;
  for (let i = 0; i < OPTIONAL_COLUMNS.length && res.error; i++) {
    const msg = res.error.message;
    const col = OPTIONAL_COLUMNS.find(c => c in current && msg.includes(c));
    if (!col) break;
    const rest = { ...current };
    delete rest[col];
    current = rest; dropped = col;
    res = await write(current);
  }
  return { ...res, droppedColumn: dropped };
}

export default function Home() {
  const [supabase, setSupabase] = useState<SupabaseClient | null>(null);
  const [configured, setConfigured] = useState(true);
  const [sessionUser, setSessionUser] = useState<{ id: string; email?: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [authMode, setAuthMode] = useState<'signin' | 'signup' | 'reset'>('signin');
  const [recovering, setRecovering] = useState(false); // true after clicking the link in a password-reset email
  const [newPassword, setNewPassword] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authMessage, setAuthMessage] = useState('');
  const [allTrades, setTrades] = useState<Trade[]>([]);        // every trade ever logged
  const [allCash, setCashMovements] = useState<CashMovement[]>([]);
  const [compoundingDay, setCompoundingDay] = useState<CompoundingDay | null>(null);
  const [plannedRisk, setPlannedRisk] = useState('10');
  const [plannedLeverage, setPlannedLeverage] = useState('');
  const [calendarMonth, setCalendarMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [selectedDay, setSelectedDay] = useState(todayLocal());
  const [cashEditingId, setCashEditingId] = useState<string | null>(null);
  const [cashForm, setCashForm] = useState({ movement_date: todayLocal(), movement_type: 'deposit' as 'deposit' | 'withdrawal', amount: '', notes: '' });
  const [profile, setProfile] = useState<Profile | null>(null);
  // Fresh start: from this date the app counts trades and deposits again from zero. Nothing is deleted;
  // older days stay in the Journal archive, and your worst days still power the STOP-screen reminders.
  const seasonStart = profile?.fresh_start_date ?? null;
  const trades = useMemo(() => seasonStart ? allTrades.filter(t => t.trade_date >= seasonStart) : allTrades, [allTrades, seasonStart]);
  const cashMovements = useMemo(() => seasonStart ? allCash.filter(m => m.movement_date >= seasonStart) : allCash, [allCash, seasonStart]);
  const [sessionJournals, setSessionJournals] = useState<SessionJournal[]>([]);
  const [weeklyReviews, setWeeklyReviews] = useState<WeeklyReview[]>([]);
  const [journalDate, setJournalDate] = useState(todayLocal());
  const [journalTab, setJournalTab] = useState<JournalTab>('pre');
  const [reviewWeek, setReviewWeek] = useState(() => weekStartOf(todayLocal()));
  const [freshDate, setFreshDate] = useState(todayLocal());
  const [openingBalance, setOpeningBalance] = useState('');
  const [dailyLimit, setDailyLimit] = useState('300');
  const [maxTrades, setMaxTrades] = useState('2');
  const [baseContracts, setBaseContracts] = useState('1');
  const [goalMode, setGoalMode] = useState<GoalMode>('none');
  const [goalValue, setGoalValue] = useState('');
  const [depositAck, setDepositAck] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [dayPopup, setDayPopup] = useState<string | null>(null);
  const [importPreview, setImportPreview] = useState<{ fileName: string; fresh: ImportedTrade[]; duplicates: number; skipped: number; problems: string[] } | null>(null);
  const [editingTradeId, setEditingTradeId] = useState<string | null>(null);
  const [entries, setEntries] = useState<NotebookRow[]>([]);
  const [nbForm, setNbForm] = useState(() => emptyEntry());
  const [nbEditingId, setNbEditingId] = useState<string | null>(null);
  const [nbShowAll, setNbShowAll] = useState(false);
  const [stopClosedAt, setStopClosedAt] = useState<number | null>(null);
  const [targetClosedAt, setTargetClosedAt] = useState<number | null>(null);
  const [greenClosedFor, setGreenClosedFor] = useState<string | null>(null); // id of the winning trade whose pop-up was closed
  const [selfStoppedDay, setSelfStoppedDay] = useState<string | null>(null);  // the day you pressed "Lock in my green day"
  const [waitClosedFor, setWaitClosedFor] = useState<string | null>(null); // id of the loss whose cooldown screen was closed
  const [phrase, setPhrase] = useState('');
  const [view, setViewState] = useState<ViewKey>('home');
  const [filter, setFilter] = useState<'all' | 'compliant' | 'rulebreak' | 'review'>('all');
  const [form, setForm] = useState(() => ({ trade_date: todayLocal(), trade_time: nowTime(), symbol: 'XAUUSD', direction: 'Long' as 'Long' | 'Short', contracts: '', exit_date: '', exit_time: '', pnl: '', setup_valid: true, confirmation_waited: true, emotion: 'Calm', notes: '' }));

  // The open page is kept in the address (#notebook, #journal ...) so refresh and the back button work.
  useEffect(() => {
    const read = () => { const h = window.location.hash.slice(1); setViewState(VIEWS.some(v => v.key === h) ? (h as ViewKey) : 'home'); };
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);
  // On phones the menu is a sideways-scrolling row: keep the open page's button in view.
  useEffect(() => { document.querySelector('.side-nav .nav-item.active')?.scrollIntoView({ block: 'nearest', inline: 'center' }); }, [view]);
  const setView = (v: ViewKey) => {
    setViewState(v);
    if (window.location.hash.slice(1) !== v) window.history.pushState(null, '', v === 'home' ? window.location.pathname : `#${v}`);
    window.scrollTo({ top: 0 });
  };

  // "Lock in my green day" is remembered on this device until the day is over.
  useEffect(() => { try { setSelfStoppedDay(localStorage.getItem('td-self-stop')); } catch { /* storage unavailable */ } }, []);
  const lockInGreenDay = () => {
    const day = todayLocal();
    setSelfStoppedDay(day); setTargetClosedAt(null);
    try { localStorage.setItem('td-self-stop', day); } catch { /* storage unavailable */ }
  };

  // Ticks every 20 seconds so the cooldown countdown stays current.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 20000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) { setConfigured(false); setLoading(false); return; }
    // A password-reset link lands here with "type=recovery" in the address.
    if (window.location.hash.includes('type=recovery')) setRecovering(true);
    const client = createClient(url, key);
    setSupabase(client);
    client.auth.getSession().then(({ data }) => {
      const user = data.session?.user;
      setSessionUser(user ? { id: user.id, email: user.email } : null);
      setLoading(false);
    });
    const { data: listener } = client.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') setRecovering(true);
      const user = session?.user;
      setSessionUser(user ? { id: user.id, email: user.email } : null);
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  const loadData = useCallback(async () => {
    if (!supabase || !sessionUser) return;
    setLoading(true);
    const [tradeRes, profileRes, cashRes, notesRes, journalRes, weeklyRes] = await Promise.all([
      fetchAll<Trade>((from, to) => supabase.from('trades').select('*').order('trade_date', { ascending: false }).order('created_at', { ascending: false }).order('id').range(from, to)),
      supabase.from('profiles').select('*').eq('id', sessionUser.id).maybeSingle(),
      fetchAll<CashMovement>((from, to) => supabase.from('cash_movements').select('*').order('movement_date', { ascending: false }).order('created_at', { ascending: false }).order('id').range(from, to)),
      fetchAll<NotebookRow>((from, to) => supabase.from('journal_entries').select('*').order('entry_date', { ascending: false }).order('entry_time', { ascending: false }).order('id').range(from, to)),
      fetchAll<SessionJournal>((from, to) => supabase.from('session_journals').select('*').order('journal_date', { ascending: false }).range(from, to)),
      fetchAll<WeeklyReview>((from, to) => supabase.from('weekly_reviews').select('*').order('week_start', { ascending: false }).range(from, to)),
    ]);
    if (journalRes.error || weeklyRes.error) setStatus('The Daily journal needs the latest database update (run supabase/migration-session-journal.sql in Supabase).');
    else { setSessionJournals(journalRes.data.map(j => ({ ...emptyJournal(j.journal_date), ...j, body_flags: j.body_flags ?? [] }))); setWeeklyReviews(weeklyRes.data); }
    // The notebook needs the newer database table. If it is missing, the rest of the app still works.
    if (notesRes.error) setStatus(`The notebook needs the latest database update (run supabase/migration-notebook-tilt.sql in Supabase): ${notesRes.error.message}`);
    else setEntries((notesRes.data ?? []) as NotebookRow[]);
    if (tradeRes.error) setStatus(`Could not load trades: ${tradeRes.error.message}`);
    else setTrades((tradeRes.data ?? []) as Trade[]);
    if (cashRes.error) setStatus(`Could not load deposits/withdrawals: ${cashRes.error.message}`);
    else setCashMovements((cashRes.data ?? []) as CashMovement[]);
    if (profileRes.data) {
      const p = profileRes.data as Profile;
      setProfile(p); setDailyLimit(String(p.daily_loss_limit)); setMaxTrades(String(p.max_trades)); setBaseContracts(String(p.base_contracts ?? 1)); setGoalMode((p.goal_mode ?? 'none') as GoalMode); setGoalValue(p.goal_value ? String(p.goal_value) : '');
    } else {
      const inserted = await supabase.from('profiles').upsert({ id: sessionUser.id, daily_loss_limit: 300, max_trades: 2, current_equity: 0 }).select().maybeSingle();
      if (inserted.data) { setProfile(inserted.data as Profile);  }
    }
    // Each day starts from the equity the app calculates: deposits minus withdrawals plus the results of all trades booked before today.
    // The starting balance is locked once the day's row exists, so trading during the day never moves today's target.
    const day = todayLocal();
    const contributed = ((cashRes.data ?? []) as CashMovement[]).reduce((s, m) => s + (m.movement_type === 'deposit' ? 1 : -1) * Number(m.amount), 0);
    const pnlBeforeToday = ((tradeRes.data ?? []) as Trade[]).filter(t => (t.exit_date ?? t.trade_date) < day).reduce((sum, t) => sum + Number(t.pnl), 0);
    const equityNow = Math.max(0, contributed + pnlBeforeToday);
    const savedProfile = profileRes.data as Profile | null;
    const profileGoalPercent = savedProfile?.goal_mode === 'percent' && Number(savedProfile.goal_value) > 0 ? Number(savedProfile.goal_value) : COMPOUND_PERCENT;
    const existingDay = await supabase.from('compounding_days').select('*').eq('user_id', sessionUser.id).eq('trading_date', day).maybeSingle();
    if (existingDay.error) setStatus(`Compounding tracker needs its database migration: ${existingDay.error.message}`);
    else if (existingDay.data) setCompoundingDay(existingDay.data as CompoundingDay);
    else if (equityNow > 0) {
      const created = await supabase.from('compounding_days').insert({ user_id: sessionUser.id, trading_date: day, starting_balance: equityNow, target_percent: profileGoalPercent }).select().single();
      if (created.data) setCompoundingDay(created.data as CompoundingDay);
      else {
        // A parallel load may have created today's row first; read it back.
        const again = await supabase.from('compounding_days').select('*').eq('user_id', sessionUser.id).eq('trading_date', day).maybeSingle();
        if (again.data) setCompoundingDay(again.data as CompoundingDay);
        else if (created.error) setStatus(`Compounding tracker needs its database migration: ${created.error.message}`);
      }
    } else setCompoundingDay(null);
    setLoading(false);
  }, [supabase, sessionUser]);

  useEffect(() => { void loadData(); }, [loadData]);

  // P&L is booked on the day you GOT OUT (the exit date), so a swing trade's loss lands on the day you took it.
  // A trade with no exit date is booked on its entry day, exactly as before.
  const bookedTrades = useMemo(() => trades.map(t => ({ ...t, trade_date: bookedDate(t), trade_time: bookedTime(t) })), [trades]);
  // All history (ignores the fresh start): used for reminders of past days and for the journal archive and insights.
  const allBookedTrades = useMemo(() => allTrades.map(t => ({ ...t, trade_date: bookedDate(t), trade_time: bookedTime(t) })), [allTrades]);
  const todayTrades = useMemo(() => bookedTrades.filter(t => t.trade_date === todayLocal()), [bookedTrades]);
  // The daily trade cap counts trades you ENTERED today.
  const todayEntryCount = trades.filter(t => t.trade_date === todayLocal()).length;
  const todayPnl = todayTrades.reduce((sum, t) => sum + Number(t.pnl), 0);
  // Today's journal: NO TRADE / OBSERVE ONLY locks the day; a READY plan can make today's limits stricter (never looser).
  const todayJournal = sessionJournals.find(j => j.journal_date === todayLocal()) ?? null;
  const preDone = !!todayJournal?.decision;
  const journalLock = todayJournal?.decision === 'no_trade' || todayJournal?.decision === 'observe';
  const planMaxLoss = todayJournal?.decision === 'ready' && todayJournal.plan_max_loss ? Number(todayJournal.plan_max_loss) : null;
  const planMaxTrades = todayJournal?.decision === 'ready' && todayJournal.plan_max_trades ? Number(todayJournal.plan_max_trades) : null;
  const baseLimit = Number(profile?.daily_loss_limit ?? dailyLimit ?? 300);
  const limit = planMaxLoss && planMaxLoss < Math.abs(baseLimit) ? planMaxLoss : baseLimit;
  const baseTradeCap = Math.min(MAX_TRADES_ALLOWED, Math.max(1, Number(profile?.max_trades ?? maxTrades ?? 2)));
  const tradeCap = planMaxTrades && planMaxTrades < baseTradeCap ? planMaxTrades : baseTradeCap;
  // Live balance: everything deposited minus withdrawn, plus every logged trade. Because this is computed
  // from the current lists, it recalculates the moment a trade (or deposit) is logged, edited or deleted.
  const contributedNow = cashMovements.reduce((s, m) => s + (m.movement_type === 'deposit' ? 1 : -1) * Number(m.amount), 0);
  const liveBalance = Math.max(0, contributedNow + trades.reduce((s, t) => s + Number(t.pnl), 0));
  // With no deposits recorded yet, fall back to the saved day snapshot (built from saved equity).
  const startBalance = contributedNow > 0 ? liveBalance : Number(compoundingDay?.starting_balance ?? 0);
  // Daily goal is chosen in the risk settings: none, a fixed amount, or a percent of the live balance (compounding).
  const activeGoalMode: GoalMode = profile?.goal_mode ?? 'none';
  const activeGoalValue = Math.max(0, Number(profile?.goal_value ?? 0));
  // The goal is locked to the balance you STARTED today with, so winning today does not raise today's target.
  // Tomorrow it is recalculated from your new balance.
  const dayStartBalance = computeDayStart(cashMovements, bookedTrades, todayLocal(), Number(compoundingDay?.starting_balance ?? 0));
  const dailyTarget = goalTarget(activeGoalMode, activeGoalValue, dayStartBalance);
  const dailyLossHit = todayPnl <= -Math.abs(limit);
  const tradeCountHit = todayEntryCount >= tradeCap;

  // ---- Capital-protection rules ------------------------------------------
  const todaySorted = useMemo(() => [...todayTrades].sort(byTradeOrder), [todayTrades]);
  const lastTodayTrade = todaySorted[todaySorted.length - 1];
  const lastLoss = lastTodayTrade && Number(lastTodayTrade.pnl) < 0 ? lastTodayTrade : null;
  const consecutiveLosses = (() => { let n = 0; for (let i = todaySorted.length - 1; i >= 0; i--) { if (Number(todaySorted[i].pnl) < 0) n++; else break; } return n; })();
  const lossStreakHit = consecutiveLosses >= MAX_CONSECUTIVE_LOSSES;
  // Cooldown after a losing trade, capped at the configured length in case a trade time was typed in wrong.
  // It starts at the later of the exit time and the moment you logged the loss, so a wrong or default time cannot skip it.
  const cooldownEndsAt = lastLoss ? Math.max(tradeMoment(lastLoss).getTime(), new Date(lastLoss.created_at).getTime()) + COOLDOWN_MINUTES * 60000 : 0;
  const cooldownMinutesLeft = cooldownEndsAt > now ? Math.min(COOLDOWN_MINUTES, Math.ceil((cooldownEndsAt - now) / 60000)) : 0;
  // Give-back limit: the best running P&L reached today versus where you are now.
  const dayPeak = runningPeak(todaySorted.map(t => Number(t.pnl)));
  // Once today's goal has been touched it stays reached for the rest of the day, even if a later trade takes P&L back below it.
  const targetReached = goalReached(dailyTarget, dayPeak);
  const targetProgress = targetReached ? 100 : dailyTarget > 0 ? Math.max(0, Math.min(100, todayPnl / dailyTarget * 100)) : 0;
  // The give-back rule only starts once the day has a meaningful peak: 10% of the goal, or 25% of the loss limit when there is no goal.
  const peakFloor = dailyTarget > 0 ? dailyTarget * 0.1 : Math.abs(limit) * 0.25;
  const giveBackHit = dayPeak >= Math.max(1, peakFloor) && todayPnl <= dayPeak * (1 - GIVE_BACK_FRACTION);
  const guardrailHit = dailyLossHit || tradeCountHit || lossStreakHit || giveBackHit || journalLock;
  const selfStopped = selfStoppedDay === todayLocal() && todayTrades.length > 0;
  const dayDone = targetReached || selfStopped; // target hit, or you chose to stop while green
  const sessionLocked = guardrailHit || dayDone;
  // Size can only go DOWN after a loss: never above half of normal size, and never above the trade that just lost.
  const normalSize = Math.max(0.01, Math.round((Number(profile?.base_contracts ?? baseContracts) || 1) * 100) / 100);
  const sizeAfterLoss = Math.max(0.01, Math.round(normalSize / 2 * 100) / 100);
  const lastSize = Number(lastTodayTrade?.contracts ?? 0);
  const allowedContracts = sessionLocked ? 0 : lastLoss ? Math.min(sizeAfterLoss, lastSize > 0 ? lastSize : sizeAfterLoss) : normalSize;
  const stopReasons = [
    todayJournal?.decision === 'no_trade' && 'You chose NO TRADE in this morning’s check-in',
    todayJournal?.decision === 'observe' && 'You chose OBSERVE ONLY in this morning’s check-in',
    dailyLossHit && `Daily loss limit reached (${money(Math.abs(limit))}${planMaxLoss ? ', today’s plan' : ''})`,
    tradeCountHit && `Trade cap reached (${tradeCap} trades${planMaxTrades && planMaxTrades < baseTradeCap ? ', today’s plan' : ''})`,
    lossStreakHit && `${consecutiveLosses} losses in a row`,
    giveBackHit && `You gave back ${Math.round(GIVE_BACK_FRACTION * 100)}% of today's peak profit (${money(dayPeak)} peak)`,
    targetReached && 'Daily target reached',
    !targetReached && selfStopped && 'You locked in a green day',
  ].filter(Boolean) as string[];
  // Single status for the banner at the top of the cockpit.
  const goState: 'stop' | 'done' | 'wait' | 'go' = guardrailHit ? 'stop' : dayDone ? 'done' : cooldownMinutesLeft > 0 ? 'wait' : 'go';
  const tradesLeft = Math.max(0, tradeCap - todayEntryCount);
  const lossRoom = Math.max(0, Math.abs(limit) + todayPnl); // how much more you can lose before the daily loss limit
  const formContracts = Number(form.contracts);
  const formOversized = Number.isFinite(formContracts) && formContracts > 0 && formContracts > allowedContracts + SIZE_TOLERANCE;
  // Depositing on a day that is currently red is the "top it up to keep going" pattern.
  // After a fresh start, the first deposit is your opening balance, not money added to chase a red day.
  const needsOpeningBalance = !!seasonStart && !cashMovements.some(m => m.movement_type === 'deposit');
  const isOpeningDeposit = needsOpeningBalance && cashForm.movement_type === 'deposit' && !cashEditingId && cashForm.movement_date >= (seasonStart ?? '');
  const redDayDeposit = !isOpeningDeposit && cashForm.movement_type === 'deposit' && cashForm.movement_date === todayLocal() && todayPnl < 0;
  const compliant = (t: Trade) => t.setup_valid && t.confirmation_waited && !t.size_rule_broken && !t.broke_lock;
  const wins = trades.filter(t => Number(t.pnl) > 0);
  const losses = trades.filter(t => Number(t.pnl) < 0);
  const totalPnl = trades.reduce((sum, t) => sum + Number(t.pnl), 0);
  const totalDeposited = cashMovements.filter(m => m.movement_type === 'deposit').reduce((sum, m) => sum + Number(m.amount), 0);
  const totalWithdrawn = cashMovements.filter(m => m.movement_type === 'withdrawal').reduce((sum, m) => sum + Number(m.amount), 0);
  const netContributions = totalDeposited - totalWithdrawn;
  // Overall equity as the app sees it: money put in, minus money taken out, plus every logged trade result.
  const overallEquity = netContributions + totalPnl;
  const depositsAfterLoss = cashMovements.filter(m => m.movement_type === 'deposit' && m.after_loss_day);
  const depositedAfterLoss = depositsAfterLoss.reduce((sum, m) => sum + Number(m.amount), 0);
  const depositsAfterLossCount = depositsAfterLoss.length;
  const equityValue = overallEquity;
  const netResultVsCapital = equityValue - netContributions;
  const monthKey = `${calendarMonth.getFullYear()}-${String(calendarMonth.getMonth() + 1).padStart(2, '0')}`;
  const monthTrades = bookedTrades.filter(t => t.trade_date.startsWith(monthKey));
  const monthPnl = monthTrades.reduce((sum, t) => sum + Number(t.pnl), 0);
  const selectedDayTrades = bookedTrades.filter(t => t.trade_date === selectedDay);
  const calendarCells = useMemo(() => { const year = calendarMonth.getFullYear(); const month = calendarMonth.getMonth(); const first = new Date(year, month, 1); const start = first.getDay(); const count = new Date(year, month + 1, 0).getDate(); return [...Array(start).fill(null), ...Array.from({ length: count }, (_, i) => `${year}-${String(month + 1).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`)]; }, [calendarMonth]);
  const calendarWeeks = useMemo(() => chunkWeeks(calendarCells), [calendarCells]);
  const dayPnl = (day: string) => bookedTrades.filter(t => t.trade_date === day).reduce((sum, t) => sum + Number(t.pnl), 0);
  const winDays = useMemo(() => {
    const days = new Map<string, number>();
    bookedTrades.forEach(t => days.set(t.trade_date, (days.get(t.trade_date) ?? 0) + Number(t.pnl)));
    return [...days.values()].filter(n => n > 0).length;
  }, [trades]);
  const redDays = useMemo(() => {
    const days = new Map<string, number>();
    bookedTrades.forEach(t => days.set(t.trade_date, (days.get(t.trade_date) ?? 0) + Number(t.pnl)));
    return [...days.values()].filter(n => n < 0).length;
  }, [trades]);
  // Imported trades you have not reviewed yet are kept out of the rule-following stats, so they cannot make them look better than they are.
  const needsReview = (t: Trade) => t.reviewed === false;
  const reviewedTrades = trades.filter(t => !needsReview(t));
  const unreviewedCount = trades.length - reviewedTrades.length;
  const ruleBreakTrades = reviewedTrades.filter(t => !compliant(t));
  const ruleBreakPnl = ruleBreakTrades.reduce((sum, t) => sum + Number(t.pnl), 0);
  const compliantTrades = reviewedTrades.filter(compliant);
  const compliantPnl = compliantTrades.reduce((sum, t) => sum + Number(t.pnl), 0);
  const avgWin = wins.length ? wins.reduce((s, t) => s + Number(t.pnl), 0) / wins.length : 0;
  const avgLoss = losses.length ? Math.abs(losses.reduce((s, t) => s + Number(t.pnl), 0) / losses.length) : 0;
  const hourReport = useMemo(() => byHour(trades), [trades]);
  const tradeNumberReport = useMemo(() => byTradeNumber(bookedTrades), [bookedTrades]);
  const holdReport = useMemo(() => byHoldTime(trades), [trades]);
  const holdCompare = useMemo(() => holdWinnersVsLosers(trades), [trades]);
  const dayAfterReport = useMemo(() => afterGreenVsRed(bookedTrades), [bookedTrades]);
  // ---- Tilt reminders ------------------------------------------------------
  const today = todayLocal();
  // Everything you wrote in the notebook on a day, worst mood first.
  const notesFor = (day: string) => entries.filter(e => e.entry_date === day && e.body.trim()).sort((a, b) => a.mood - b.mood || (a.entry_time ?? '').localeCompare(b.entry_time ?? '')).map(e => e.body.trim());
  // The days to remember: your worst losing days, plus any red day you wrote a note about. Today is left out.
  const rememberedDays = useMemo(() => {
    const worst = worstDays(allBookedTrades, 3, today);
    const noted = worstDays(allBookedTrades, 1000, today).filter(d => entries.some(e => e.entry_date === d.day && e.body.trim()));
    const all = new Map<string, DayResult>();
    [...worst, ...noted].forEach(d => all.set(d.day, d));
    return [...all.values()].sort((a, b) => a.pnl - b.pnl).slice(0, 4).map(d => ({ ...d, notes: notesFor(d.day) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allBookedTrades, entries, today]);
  const brokenDays = useMemo(() => brokenLimitDays(allBookedTrades.filter(t => t.trade_date < today), tradeCap, limit), [allBookedTrades, today, tradeCap, limit]);
  const quoteDay = rememberedDays.find(d => d.notes.length);
  // Notebook report: how your moods and tags line up with your trading days.
  const journalTrades = useMemo(() => allBookedTrades.map(t => ({ trade_date: t.trade_date, pnl: t.pnl, ruleBreak: t.reviewed !== false && !compliant(t) })), [allBookedTrades]);
  const nbDays = useMemo(() => notebookDays(entries, journalTrades), [entries, journalTrades]);
  const readiness = useMemo(() => readinessReport(sessionJournals, journalTrades, today), [sessionJournals, journalTrades, today]);
  const dayFacts = (day: string) => { const ts = allBookedTrades.filter(t => t.trade_date === day); return { pnl: Math.round(ts.reduce((s, t) => s + Number(t.pnl), 0) * 100) / 100, trades: ts.length, ruleBreaks: ts.filter(t => t.reviewed !== false && !compliant(t)).length, lockedTrades: ts.filter(t => t.broke_lock).length }; };
  const pnlFor = (day: string) => allBookedTrades.some(t => t.trade_date === day) ? dayFacts(day).pnl : null;
  // Latest lesson written before the selected day, and the commitment from last week's review.
  const lessonBefore = (day: string) => { const j = sessionJournals.filter(x => x.journal_date < day && x.post_lesson.trim()).sort((a, b) => b.journal_date.localeCompare(a.journal_date))[0]; return j ? { day: j.journal_date, text: j.post_lesson.trim() } : null; };
  const commitmentFor = (day: string) => { const ws = weekStartOf(day); const w = weeklyReviews.filter(r => r.week_start < ws && r.practise_behaviour.trim()).sort((a, b) => b.week_start.localeCompare(a.week_start))[0]; return w ? w.practise_behaviour.trim() : null; };
  const archiveDays: ArchiveDay[] = useMemo(() => {
    const days = new Set<string>([...allBookedTrades.map(t => t.trade_date), ...sessionJournals.map(j => j.journal_date), ...entries.map(e => e.entry_date)]);
    return [...days].sort((a, b) => b.localeCompare(a)).map(day => {
      const ts = allBookedTrades.filter(t => t.trade_date === day);
      return {
        day, trades: ts.length, pnl: ts.length ? Math.round(ts.reduce((s, t) => s + Number(t.pnl), 0) * 100) / 100 : null,
        journal: sessionJournals.find(j => j.journal_date === day) ?? null,
        notes: entries.filter(e => e.entry_date === day).sort((a, b) => (a.entry_time ?? '').localeCompare(b.entry_time ?? '')).map(e => ({ id: e.id, time: e.entry_time, mood: e.mood, tags: e.tags ?? [], body: e.body })),
      };
    });
  }, [allBookedTrades, sessionJournals, entries]);
  const moodReport = useMemo(() => byMood(nbDays), [nbDays]);
  const tagReport = useMemo(() => byTag(nbDays), [nbDays]);
  const usedTags = useMemo(() => [...new Set([...PRESET_TAGS, ...entries.flatMap(e => e.tags ?? [])])], [entries]);
  const shownEntries = nbShowAll ? entries : entries.slice(0, 12);
  const showStopScreen = goState === 'stop' && (stopClosedAt === null || now - stopClosedAt > STOP_RESHOW_MINUTES * 60000);
  const showWaitScreen = goState === 'wait' && !!lastLoss && waitClosedFor !== lastLoss.id;
  // Green-day reminders: your past days where you were up and gave it back, and what trading on while green has done.
  const dayPaths: DayPath[] = useMemo(() => {
    const m = new Map<string, Trade[]>();
    allBookedTrades.forEach(t => m.set(t.trade_date, [...(m.get(t.trade_date) ?? []), t]));
    return [...m].map(([day, ts]) => ({ day, pnls: [...ts].sort(byTradeOrder).map(t => Number(t.pnl)) }));
  }, [allBookedTrades]);
  const giveBacks = useMemo(() => greenGiveBacks(dayPaths, 3, today).map(g => ({ ...g, notes: notesFor(g.day) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dayPaths, today, entries]);
  const whileGreen = useMemo(() => tradesWhileGreen(dayPaths, today), [dayPaths, today]);
  const lastWin = lastTodayTrade && Number(lastTodayTrade.pnl) > 0 ? lastTodayTrade : null;
  const showTargetScreen = goState === 'done' && (targetClosedAt === null || now - targetClosedAt > STOP_RESHOW_MINUTES * 60000);
  const showGreenScreen = goState === 'go' && todayPnl > 0 && !!lastWin && greenClosedFor !== lastWin.id;
  const lockedTrades = trades.filter(t => t.broke_lock);
  const lockedPnl = lockedTrades.reduce((s, t) => s + Number(t.pnl), 0);
  const shownTrades = trades.filter(t => filter === 'all' ? true : filter === 'review' ? needsReview(t) : needsReview(t) ? false : filter === 'compliant' ? compliant(t) : !compliant(t));
  // One point per trading day for the dashboard charts.
  const chartDays = useMemo(() => { const m = new Map<string, number>(); bookedTrades.forEach(t => m.set(t.trade_date, (m.get(t.trade_date) ?? 0) + Number(t.pnl))); return [...m].map(([day, pnl]) => ({ day, pnl: Math.round(pnl * 100) / 100 })); }, [bookedTrades]);

  async function handleAuth(e: FormEvent) {
    e.preventDefault(); if (!supabase) return;
    setAuthMessage(''); setSaving(true);
    const result = authMode === 'signin'
      ? await supabase.auth.signInWithPassword({ email, password })
      : await supabase.auth.signUp({ email, password });
    if (result.error) setAuthMessage(result.error.message);
    else if (authMode === 'signup' && !result.data.session) setAuthMessage('Account created. Check your email to confirm, then sign in.');
    else setAuthMessage('');
    setSaving(false);
  }

  function editTrade(trade: Trade) {
    setEditingTradeId(trade.id);
    setForm({
      trade_date: trade.trade_date,
      trade_time: trade.trade_time ?? '',
      exit_date: trade.exit_date ?? '',
      exit_time: trade.exit_time ? trade.exit_time.slice(0, 5) : '',
      symbol: trade.symbol,
      direction: trade.direction,
      contracts: trade.contracts != null ? String(trade.contracts) : '',
      pnl: String(trade.pnl),
      setup_valid: trade.setup_valid,
      confirmation_waited: trade.confirmation_waited,
      emotion: trade.emotion,
      notes: trade.notes ?? '',
    });
    setStatus('');
    setDayPopup(null);
    setShowForm(true);
  }

  function cancelTradeEdit() {
    setEditingTradeId(null);
    setForm({ trade_date: todayLocal(), trade_time: nowTime(), symbol: 'XAUUSD', direction: 'Long', contracts: '', exit_date: '', exit_time: '', pnl: '', setup_valid: true, confirmation_waited: true, emotion: 'Calm', notes: '' });
    setShowForm(false);
  }

  // Opens an empty trade form with the clicked calendar date filled in.
  function newTradeOn(day: string) {
    setDayPopup(null);
    setEditingTradeId(null);
    setForm({ trade_date: day, trade_time: nowTime(), symbol: 'XAUUSD', direction: 'Long', contracts: '', exit_date: '', exit_time: '', pnl: '', setup_valid: true, confirmation_waited: true, emotion: 'Calm', notes: '' });
    setShowForm(true);
  }

  // Calendar click: days with trades show them first, empty days go straight to the form.
  function openDay(day: string) {
    setSelectedDay(day);
    setStatus('');
    cancelTradeEdit();
    if (bookedTrades.some(t => t.trade_date === day)) setDayPopup(day);
    else newTradeOn(day);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function addTrade(e: FormEvent) {
    e.preventDefault(); if (!supabase || !sessionUser) return;
    if (!form.pnl.trim() || !Number.isFinite(Number(form.pnl))) { setStatus('Enter a valid trade P&L.'); return; }
    const exitMsg = exitProblem(form.trade_date, form.trade_time, form.exit_date, form.exit_time);
    if (exitMsg) { setStatus(exitMsg); return; }
    const contractsUsed = Number(form.contracts);
    if (!form.contracts.trim() || !Number.isFinite(contractsUsed) || contractsUsed < 0.01 || Math.abs(contractsUsed * 100 - Math.round(contractsUsed * 100)) > 1e-6) { setStatus('Enter your lot size as a number with up to 2 decimals, at least 0.01 (for example 0.80).'); return; }
    setSaving(true); setStatus('');
    const tradeValues = {
      user_id: sessionUser.id, trade_date: form.trade_date, trade_time: form.trade_time || null, exit_date: form.exit_date || (form.exit_time ? form.trade_date : null), exit_time: form.exit_time || null, symbol: form.symbol.trim().toUpperCase(), direction: form.direction,
      contracts: contractsUsed,
      pnl: Number(form.pnl), setup_valid: form.setup_valid, confirmation_waited: form.confirmation_waited,
      emotion: form.emotion, notes: form.notes.trim(),
    };
    // The size check runs only when a NEW trade is logged for today, against the rules as they stood before this trade.
    // Back-dated trades and edits are not re-judged.
    const oversizedAtEntry = !editingTradeId && form.trade_date === todayLocal() && contractsUsed > allowedContracts + SIZE_TOLERANCE;
    // A new trade for today logged while the banner said STOP, DONE or WAIT is marked, so the cost of overtrading shows up in the stats.
    const lockAtEntry = !editingTradeId && form.trade_date === todayLocal() ? (guardrailHit ? 'stop' : dayDone ? 'after-target' : cooldownMinutesLeft > 0 ? 'cooldown' : null) : null;
    const insertRow = { ...tradeValues, size_rule_broken: oversizedAtEntry, ...(lockAtEntry ? { broke_lock: lockAtEntry } : {}) };
    // Saving an edit is your review: it marks an imported trade as reviewed.
    const result = editingTradeId
      ? await writeWithFallback({ ...tradeValues, reviewed: true }, r => supabase.from('trades').update(r).eq('id', editingTradeId).eq('user_id', sessionUser.id).select().single())
      : await writeWithFallback(insertRow, r => supabase.from('trades').insert(r).select().single());
    if (result.error) {
      setStatus(`Could not ${editingTradeId ? 'update' : 'save'} trade: ${result.error.message}`);
    } else if (result.data) {
      const savedTrade = result.data as Trade;
      setTrades(current => {
        const withoutEdited = current.filter(t => t.id !== savedTrade.id);
        return [savedTrade, ...withoutEdited].sort((a, b) =>
          b.trade_date.localeCompare(a.trade_date) ||
          (b.trade_time ?? '').localeCompare(a.trade_time ?? '') ||
          b.created_at.localeCompare(a.created_at)
        );
      });
      setStatus(editingTradeId ? 'Trade updated. Equity, daily P&L and target progress refreshed.' : oversizedAtEntry ? `Trade saved and marked OVERSIZED: you traded ${lots(contractsUsed)} lots and the guard allowed ${lots(allowedContracts)}. It counts as a rule break. Equity is now ${money(overallEquity + Number(tradeValues.pnl))}.` : `Trade saved. Equity is now ${money(overallEquity + Number(tradeValues.pnl))}.`);
      setEditingTradeId(null);
      setForm({ trade_date: todayLocal(), trade_time: nowTime(), symbol: 'XAUUSD', direction: 'Long', contracts: '', exit_date: '', exit_time: '', pnl: '', setup_valid: true, confirmation_waited: true, emotion: 'Calm', notes: '' });
      setShowForm(false);
      // Refresh the saved compounding snapshot in the background without relying
      // on a second trades fetch for the visible progress bar to update.
      void loadData();
    }
    setSaving(false);
  }


  async function deleteTrade(trade: Trade) {
    if (!supabase || !sessionUser) return;
    const todaysLoss = bookedDate(trade) === todayLocal() && Number(trade.pnl) < 0;
    const confirmed = window.confirm(todaysLoss
      ? `This is one of TODAY'S LOSSES (${money(Number(trade.pnl))}). Deleting it can lift today's STOP, but it does not give the money back.\n\nOnly delete it if it was logged by mistake. Delete it?`
      : `Delete the ${trade.symbol} trade from ${trade.trade_date} with P&L ${money(Number(trade.pnl))}? This cannot be undone.`);
    if (!confirmed) return;
    setSaving(true);
    setStatus('');
    const { error } = await supabase.from('trades').delete().eq('id', trade.id).eq('user_id', sessionUser.id);
    if (error) {
      setStatus(`Could not delete trade: ${error.message}`);
    } else {
      setTrades(items => items.filter(item => item.id !== trade.id));
      setStatus(`Trade deleted. Equity is now ${money(overallEquity - Number(trade.pnl))}.`);
      if (editingTradeId === trade.id) cancelTradeEdit();
    }
    setSaving(false);
  }

  async function saveCashMovement(e: FormEvent) {
    e.preventDefault(); if (!supabase || !sessionUser) return;
    const amount = Number(cashForm.amount);
    if (!Number.isFinite(amount) || amount <= 0) { setStatus('Enter a positive amount for the deposit or withdrawal.'); return; }
    const isEdit = cashEditingId !== null;
    if (seasonStart && cashForm.movement_date < seasonStart) { setStatus(`Not saved: this ${cashForm.movement_type} is dated ${longDate(cashForm.movement_date)}, before your fresh start on ${longDate(seasonStart)}. It would never be counted. Change the date to ${longDate(seasonStart)} or later, or move your fresh start on Capital & cash flow.`); return; }
    if (!isEdit && redDayDeposit && !depositAck) { setStatus(`Today is ${money(todayPnl)}. Read the warning above the button and tick the box if you still want to record this deposit.`); return; }
    setSaving(true); setStatus('');
    const values = { movement_date: cashForm.movement_date, movement_type: cashForm.movement_type, amount, notes: cashForm.notes.trim() || (isOpeningDeposit ? 'Opening balance (fresh start)' : '') };
    // Editing keeps the original "made after a losing day" mark; it is only set when a deposit is first recorded.
    const { data, error } = isEdit
      ? await supabase.from('cash_movements').update(values).eq('id', cashEditingId).eq('user_id', sessionUser.id).select().single()
      : await supabase.from('cash_movements').insert({ ...values, user_id: sessionUser.id, after_loss_day: redDayDeposit }).select().single();
    if (error) setStatus(`Could not save cash movement: ${error.message}`);
    else {
      const saved = data as CashMovement;
      setCashMovements(items => [saved, ...items.filter(m => m.id !== saved.id)].sort((a, b) => b.movement_date.localeCompare(a.movement_date) || b.created_at.localeCompare(a.created_at)));
      setCashForm({ movement_date: todayLocal(), movement_type: 'deposit', amount: '', notes: '' }); setCashEditingId(null); setDepositAck(false); void loadData();
      setStatus(isEdit ? 'Deposit/withdrawal updated. Equity recalculated.' : isOpeningDeposit ? 'Opening balance saved. Your equity now starts from it.' : redDayDeposit ? 'Deposit saved and marked as made after a losing day.' : 'Deposit/withdrawal saved.');
    }
    setSaving(false);
  }

  // Saves a notebook entry (new, or the one being edited). Returns true when it worked.
  async function saveEntry(values: { entry_date: string; entry_time: string; mood: number; tags: string[]; body: string }, editingId: string | null = null): Promise<boolean> {
    if (!supabase || !sessionUser) return false;
    if (!values.body.trim() && values.tags.length === 0) { setStatus('Write a few words or pick a tag before saving.'); return false; }
    setSaving(true);
    const row = { user_id: sessionUser.id, entry_date: values.entry_date, entry_time: values.entry_time || null, mood: values.mood, tags: values.tags, body: values.body.trim() };
    const { data, error } = editingId
      ? await supabase.from('journal_entries').update(row).eq('id', editingId).eq('user_id', sessionUser.id).select().single()
      : await supabase.from('journal_entries').insert(row).select().single();
    setSaving(false);
    if (error) { setStatus(`Could not save the notebook entry: ${error.message}`); return false; }
    const saved = data as NotebookRow;
    setEntries(list => [saved, ...list.filter(e => e.id !== saved.id)].sort((a, b) => b.entry_date.localeCompare(a.entry_date) || (b.entry_time ?? '').localeCompare(a.entry_time ?? '')));
    setStatus(editingId ? 'Notebook entry updated.' : 'Saved to your notebook.');
    return true;
  }

  async function submitNotebook(e: FormEvent) {
    e.preventDefault();
    const custom = nbForm.custom.split(',').map(t => t.trim()).filter(Boolean);
    const tags = [...new Set([...nbForm.tags, ...custom])];
    if (await saveEntry({ ...nbForm, entry_date: journalDate, tags }, nbEditingId)) { setNbForm(emptyEntry(journalDate)); setNbEditingId(null); }
  }

  function editEntry(entry: NotebookRow) {
    setNbEditingId(entry.id);
    setNbForm({ entry_date: entry.entry_date, entry_time: (entry.entry_time ?? '').slice(0, 5), mood: entry.mood, tags: entry.tags ?? [], custom: '', body: entry.body });
    setJournalDate(entry.entry_date); setJournalTab('during'); setDayPopup(null); setView('daily');
  }

  async function deleteEntry(entry: NotebookRow) {
    if (!supabase || !sessionUser || !window.confirm('Delete this notebook entry?')) return;
    const { error } = await supabase.from('journal_entries').delete().eq('id', entry.id).eq('user_id', sessionUser.id);
    if (error) setStatus(`Could not delete the entry: ${error.message}`);
    else { setEntries(list => list.filter(e => e.id !== entry.id)); if (nbEditingId === entry.id) { setNbEditingId(null); setNbForm(emptyEntry()); } }
  }

  // Opens the Daily journal on a day (default today), on the given tab.
  function openJournal(day = todayLocal(), tab: JournalTab = 'pre') {
    setJournalDate(day); setJournalTab(tab);
    if (!nbEditingId) setNbForm(emptyEntry(day));
    setDayPopup(null);
    setView('daily');
  }
  function openNotebook(day?: string) {
    if (day) { setNbEditingId(null); setNbForm(emptyEntry(day)); }
    openJournal(day ?? journalDate, 'during');
  }

  function editCashMovement(m: CashMovement) {
    setCashEditingId(m.id);
    setCashForm({ movement_date: m.movement_date, movement_type: m.movement_type, amount: String(m.amount), notes: m.notes ?? '' });
    setDepositAck(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function deleteCashMovement(m: CashMovement) {
    if (!supabase || !sessionUser) return;
    if (!window.confirm(`Delete this ${m.movement_type} of ${money(Number(m.amount))} from ${m.movement_date}? Your equity will be recalculated.`)) return;
    setSaving(true);
    const { error } = await supabase.from('cash_movements').delete().eq('id', m.id).eq('user_id', sessionUser.id);
    if (error) setStatus(`Could not delete: ${error.message}`);
    else { setCashMovements(items => items.filter(x => x.id !== m.id)); if (cashEditingId === m.id) { setCashEditingId(null); setCashForm({ movement_date: todayLocal(), movement_type: 'deposit', amount: '', notes: '' }); } setStatus('Deleted. Equity recalculated.'); void loadData(); }
    setSaving(false);
  }

  // One pre/post journal per day and one review per week: saving updates the existing one instead of adding a copy.
  async function saveJournal(j: SessionJournal): Promise<boolean> {
    if (!supabase || !sessionUser) return false;
    setSaving(true);
    const { id: _id, created_at: _c, ...rest } = j;
    const { data, error } = await supabase.from('session_journals').upsert({ ...rest, user_id: sessionUser.id, updated_at: new Date().toISOString() }, { onConflict: 'user_id,journal_date' }).select().single();
    setSaving(false);
    if (error) { setStatus(`Could not save the journal: ${error.message}`); return false; }
    const saved = { ...emptyJournal(j.journal_date), ...(data as SessionJournal) };
    setSessionJournals(list => [saved, ...list.filter(x => x.journal_date !== saved.journal_date)].sort((a, b) => b.journal_date.localeCompare(a.journal_date)));
    return true;
  }
  async function saveWeekly(w: WeeklyReview): Promise<boolean> {
    if (!supabase || !sessionUser) return false;
    setSaving(true);
    const { id: _id, created_at: _c, ...rest } = w;
    const { data, error } = await supabase.from('weekly_reviews').upsert({ ...rest, user_id: sessionUser.id, updated_at: new Date().toISOString() }, { onConflict: 'user_id,week_start' }).select().single();
    setSaving(false);
    if (error) { setStatus(`Could not save the weekly review: ${error.message}`); return false; }
    const saved = data as WeeklyReview;
    setWeeklyReviews(list => [saved, ...list.filter(x => x.week_start !== saved.week_start)].sort((a, b) => b.week_start.localeCompare(a.week_start)));
    return true;
  }
  async function setFreshStart(date: string | null) {
    if (!supabase || !sessionUser) return;
    if (date && !window.confirm(`Start fresh from ${date}?\n\nFrom that day your equity, P&L, stats, calendar, charts and trade history count from zero. Nothing is deleted: older trades and every journal note stay in the Journal archive, and you can undo this any time.`)) return;
    setSaving(true);
    const { data, error } = await supabase.from('profiles').update({ fresh_start_date: date }).eq('id', sessionUser.id).select().single();
    if (error) { setSaving(false); setStatus(`Could not set the fresh start: ${error.message}. Run supabase/migration-session-journal.sql in Supabase first.`); return; }
    setProfile(data as Profile);
    const amount = Number(openingBalance);
    if (date && openingBalance.trim() && Number.isFinite(amount) && amount > 0) {
      const { data: dep, error: depErr } = await supabase.from('cash_movements').insert({ user_id: sessionUser.id, movement_date: date, movement_type: 'deposit', amount, notes: 'Opening balance (fresh start)', after_loss_day: false }).select().single();
      if (depErr) setStatus(`Fresh start set, but the opening balance could not be saved: ${depErr.message}`);
      else { setCashMovements(items => [dep as CashMovement, ...items]); setOpeningBalance(''); }
    }
    setSaving(false);
    setStatus(date ? `Fresh start set: the app now counts from ${date}. Your older days are in the Journal archive.` : 'Fresh start removed: the app counts all your history again.');
  }

  async function addOpeningBalance() {
    if (!supabase || !sessionUser || !seasonStart) return;
    const amount = Number(openingBalance);
    if (!Number.isFinite(amount) || amount <= 0) { setStatus('Enter your opening balance as a positive number.'); return; }
    setSaving(true);
    const { data, error } = await supabase.from('cash_movements').insert({ user_id: sessionUser.id, movement_date: seasonStart, movement_type: 'deposit', amount, notes: 'Opening balance (fresh start)', after_loss_day: false }).select().single();
    setSaving(false);
    if (error) { setStatus(`Could not save the opening balance: ${error.message}`); return; }
    setCashMovements(items => [data as CashMovement, ...items]);
    setOpeningBalance('');
    setStatus(`Opening balance of ${money(amount)} saved. Your equity now starts from it.`);
  }

  async function sendPasswordReset(e: FormEvent) {
    e.preventDefault(); if (!supabase) return;
    setSaving(true); setAuthMessage('');
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin });
    setSaving(false);
    setAuthMessage(error ? error.message : 'If that email has an account, a reset link is on its way. Open it on this device.');
  }

  async function saveNewPassword(e: FormEvent) {
    e.preventDefault(); if (!supabase) return;
    if (newPassword.length < 6) { setAuthMessage('Use at least 6 characters.'); return; }
    setSaving(true); setAuthMessage('');
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    setSaving(false);
    if (error) { setAuthMessage(error.message); return; }
    setRecovering(false); setNewPassword('');
    window.history.replaceState(null, '', window.location.pathname);
    setStatus('Password updated. You are signed in.');
  }

  async function saveSettings(e: FormEvent) {
    e.preventDefault(); if (!supabase || !sessionUser) return;
    const l = Number(dailyLimit), c = Number(maxTrades), b = Number(baseContracts);
    const g = goalMode === 'none' ? 0 : Number(goalValue);
    if (goalMode !== 'none' && (!Number.isFinite(g) || g <= 0 || (goalMode === 'percent' && g > 100))) { setStatus(goalMode === 'percent' ? 'Enter a daily goal between 0 and 100 percent of your balance.' : 'Enter a daily goal amount greater than 0.'); return; }
    if (!Number.isFinite(l) || l <= 0 || !Number.isInteger(c) || c < 1 || c > MAX_TRADES_ALLOWED) { setStatus(`Use a positive loss limit and a whole-number trade cap between 1 and ${MAX_TRADES_ALLOWED}.`); return; }
    if (!Number.isFinite(b) || b < 0.01 || b > 100 || Math.abs(b * 100 - Math.round(b * 100)) > 1e-6) { setStatus('Use a lot size between 0.01 and 100, with up to 2 decimals, for your normal size.'); return; }
    // Loosening your limits is only allowed before your first trade of the day. Mid-session is exactly when tilt wants
    // "just one more", so stricter changes go through any time, looser ones wait until tomorrow.
    const sessionStarted = todayEntryCount > 0 || todayTrades.length > 0;
    const goalLoosened = activeGoalMode !== 'none' && (goalMode === 'none' || goalMode !== activeGoalMode || g > activeGoalValue);
    const loosened = l > Math.abs(baseLimit) || c > baseTradeCap || b > normalSize + SIZE_TOLERANCE || goalLoosened;
    if (sessionStarted && loosened) {
      setStatus(`Your session has started (${todayTrades.length} ${todayTrades.length === 1 ? 'trade' : 'trades'} today). You can make your limits stricter now, but a bigger loss limit, more trades, bigger size or a different goal can only be set before your first trade of the day. Change it tomorrow, with a clear head.`);
      return;
    }
    setSaving(true);
    const { data, error } = await supabase.from('profiles').upsert({ id: sessionUser.id, daily_loss_limit: l, max_trades: c, base_contracts: b, goal_mode: goalMode, goal_value: g }).select().single();
    if (error) setStatus(`Could not save settings: ${error.message}`);
    else { setProfile(data as Profile); setStatus('Risk settings saved. These are journal guardrails, not a broker lockout.'); }
    setSaving(false);
  }

  function exportCSV() {
    const headers = ['trade_date','trade_time','exit_date','exit_time','symbol','direction','lots','pnl_cad','setup_valid','confirmation_waited','size_rule_broken','taken_while_locked','reviewed','emotion','notes','created_at'];
    const quote = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const rows = trades.map(t => [t.trade_date, t.trade_time ?? '', t.exit_date ?? '', t.exit_time ?? '', t.symbol, t.direction, t.contracts ?? '', Number(t.pnl), t.setup_valid, t.confirmation_waited, Boolean(t.size_rule_broken), t.broke_lock ?? '', t.reviewed !== false, t.emotion, t.notes, t.created_at]);
    const csv = [headers, ...rows].map(row => row.map(quote).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = `trade-discipline-${todayLocal()}.csv`; link.click();
    URL.revokeObjectURL(url);
  }

  async function chooseImportFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; e.target.value = '';
    if (!file) return;
    if (file.size > 5_000_000) { setStatus('That file is too big for an import (limit 5 MB). Export a shorter date range.'); return; }
    const parsed = parseTradeReport(await file.text());
    const { fresh, duplicates } = splitDuplicates(parsed.trades, allTrades);
    setImportPreview({ fileName: file.name, fresh, duplicates, skipped: parsed.skipped, problems: parsed.problems });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function confirmImport() {
    if (!supabase || !sessionUser || !importPreview || importPreview.fresh.length === 0) return;
    setSaving(true); setStatus('');
    const rows = importPreview.fresh.map(t => ({ ...t, user_id: sessionUser.id, setup_valid: true, confirmation_waited: true, emotion: 'Calm', notes: 'Imported from broker report', size_rule_broken: false, reviewed: false }));
    for (let i = 0; i < rows.length; i += 200) {
      let { error } = await supabase.from('trades').insert(rows.slice(i, i + 200));
      // Database not updated yet: save without the review flag rather than fail.
      if (error && error.message.includes('reviewed')) ({ error } = await supabase.from('trades').insert(rows.slice(i, i + 200).map(({ reviewed: _r, ...rest }) => rest)));
      if (error) { setStatus(`Import stopped after ${i} trades: ${error.message}. Nothing after that was saved, so you can fix it and import again; trades already saved are skipped as duplicates.`); setSaving(false); void loadData(); return; }
    }
    setStatus(`Imported ${rows.length} trade${rows.length === 1 ? '' : 's'} into your journal. The calendar and totals are updated.`);
    setImportPreview(null); setSaving(false); void loadData();
  }

  async function signOut() { await supabase?.auth.signOut(); setTrades([]); setProfile(null); }

  if (!configured) return <main className="setup-page"><div className="setup-card"><div className="brand-mark">TD</div><p className="eyebrow">YOUR PRIVATE TRADING JOURNAL</p><h1>Let's connect your journal.</h1><p className="muted">Add your Supabase project URL and publishable/anon key to a local <code>.env.local</code> file. Then run the SQL in <code>supabase/schema.sql</code>. Full setup instructions are in README.md.</p><pre>NEXT_PUBLIC_SUPABASE_URL=...{`\n`}NEXT_PUBLIC_SUPABASE_ANON_KEY=...</pre></div></main>;
  if (loading && !sessionUser) return <main className="setup-page"><div className="loading-dot"/><p className="muted">Opening your journal…</p></main>;
  if (recovering) return <main className="setup-page"><div className="auth-card"><div className="brand-mark">TD</div><p className="eyebrow">TRADE DISCIPLINE</p><h1>Set a new password</h1>{sessionUser ? <form onSubmit={saveNewPassword} className="stack"><label>New password<input type="password" value={newPassword} onChange={e => setNewPassword(e.target.value)} required minLength={6} autoComplete="new-password" placeholder="At least 6 characters"/></label><button className="button primary full" disabled={saving}>{saving ? 'Please wait…' : 'Save new password'}</button></form> : <p className="muted">Checking your reset link… If nothing happens, the link may have expired. <button className="text-button" onClick={() => { setRecovering(false); setAuthMode('reset'); }}>Send a new one</button></p>}{authMessage && <p className="notice">{authMessage}</p>}</div></main>;
  if (!sessionUser && authMode === 'reset') return <main className="setup-page"><div className="auth-card"><div className="brand-mark">TD</div><p className="eyebrow">TRADE DISCIPLINE</p><h1>Reset your password</h1><p className="muted">Enter your email and we will send you a link to set a new password.</p><form onSubmit={sendPasswordReset} className="stack"><label>Email<input type="email" value={email} onChange={e => setEmail(e.target.value)} required autoComplete="email" placeholder="you@example.com"/></label><button className="button primary full" disabled={saving}>{saving ? 'Please wait…' : 'Send reset link'}</button></form>{authMessage && <p className="notice">{authMessage}</p>}<p className="auth-switch"><button className="text-button" onClick={() => { setAuthMode('signin'); setAuthMessage(''); }}>Back to sign in</button></p></div></main>;
  if (!sessionUser) return <main className="setup-page"><div className="auth-card"><div className="brand-mark">TD</div><p className="eyebrow">TRADE DISCIPLINE</p><h1>Trade the plan.<br/><em>Protect the account.</em></h1><p className="muted">A private trading journal built around execution, risk and emotional patterns.</p><form onSubmit={handleAuth} className="stack"><label>Email<input type="email" value={email} onChange={e => setEmail(e.target.value)} required autoComplete="email" placeholder="you@example.com"/></label><label>Password<input type="password" value={password} onChange={e => setPassword(e.target.value)} required minLength={6} autoComplete={authMode === 'signin' ? 'current-password' : 'new-password'} placeholder="At least 6 characters"/></label><button className="button primary full" disabled={saving}>{saving ? 'Please wait…' : authMode === 'signin' ? 'Sign in' : 'Create account'}</button></form>{authMode === 'signin' && <p className="auth-switch"><button className="text-button" onClick={() => { setAuthMode('reset'); setAuthMessage(''); }}>Forgot password?</button></p>}{authMessage && <p className="notice">{authMessage}</p>}<p className="auth-switch">{authMode === 'signin' ? 'New here?' : 'Already have an account?'} <button className="text-button" onClick={() => { setAuthMode(authMode === 'signin' ? 'signup' : 'signin'); setAuthMessage(''); }}>{authMode === 'signin' ? 'Create an account' : 'Sign in'}</button></p><p className="tiny muted">Your journal is private to your account. Do not store broker passwords or API keys here.</p></div></main>;

  return <main className="app-shell">
    {showStopScreen && <TiltScreen mode="stop" reasons={stopReasons} todayPnl={todayPnl} todayCount={todayTrades.length} minutesLeft={0} maxSize="" remembered={rememberedDays} giveBacks={giveBacks} whileGreen={whileGreen} broken={brokenDays} saving={saving} onSaveNote={(text, mood) => saveEntry({ entry_date: today, entry_time: nowTime(), mood, tags: ['Tilt', 'During the session'], body: text })} onClose={() => setStopClosedAt(Date.now())} />}
    {showTargetScreen && <TiltScreen mode="target" selfStopped={!targetReached} reasons={stopReasons} todayPnl={todayPnl} todayCount={todayTrades.length} minutesLeft={0} maxSize="" remembered={rememberedDays.slice(0, 2)} giveBacks={giveBacks} whileGreen={whileGreen} broken={brokenDays} saving={saving} onSaveNote={(text, mood) => saveEntry({ entry_date: today, entry_time: nowTime(), mood, tags: ['Green day', 'Stopped on time'], body: text })} onClose={() => setTargetClosedAt(Date.now())} />}
    {showGreenScreen && <TiltScreen mode="green" reasons={[]} todayPnl={todayPnl} todayCount={todayTrades.length} minutesLeft={0} maxSize={`${lots(allowedContracts)} ${allowedContracts === 1 ? 'lot' : 'lots'}`} remembered={rememberedDays.slice(0, 1)} giveBacks={giveBacks} whileGreen={whileGreen} target={dailyTarget > 0 ? dailyTarget : null} broken={brokenDays} saving={saving} onSaveNote={(text, mood) => saveEntry({ entry_date: today, entry_time: nowTime(), mood, tags: ['Green day', 'During the session'], body: text })} onLockIn={() => { setGreenClosedFor(lastWin?.id ?? null); lockInGreenDay(); }} onClose={() => setGreenClosedFor(lastWin?.id ?? null)} />}
    {!showStopScreen && showWaitScreen && <TiltScreen mode="wait" reasons={[]} todayPnl={todayPnl} todayCount={todayTrades.length} minutesLeft={cooldownMinutesLeft} maxSize={`${lots(allowedContracts)} ${allowedContracts === 1 ? 'lot' : 'lots'}`} remembered={rememberedDays.slice(0, 2)} broken={brokenDays} saving={saving} onSaveNote={(text, mood) => saveEntry({ entry_date: today, entry_time: nowTime(), mood, tags: ['After a loss', 'During the session'], body: text })} onClose={() => setWaitClosedFor(lastLoss?.id ?? null)} />}
    <aside className="sidebar"><div className="brand-row"><div className="brand-mark small">TD</div><div><strong>TRADE</strong><span>DISCIPLINE</span></div></div><nav className="side-nav" aria-label="Sections">{VIEWS.map(v => <Fragment key={v.key}>{v.group && <div className="side-label">{v.group}</div>}<button type="button" className={`nav-item ${view === v.key ? 'active' : ''}`} aria-current={view === v.key ? 'page' : undefined} onClick={() => setView(v.key)}><span className="nav-icon">{v.icon}</span> <span>{v.label}</span>{v.key === 'home' && goState !== 'go' && <em className={`nav-badge nav-${goState}`}>{goState.toUpperCase()}</em>}{v.key === 'daily' && !preDone && <em className="nav-badge nav-wait">TO DO</em>}</button></Fragment>)}</nav><div className="sidebar-bottom"><div className="profile-dot">{(sessionUser.email ?? 'T').slice(0,1).toUpperCase()}</div><div className="profile-email">{sessionUser.email}<span>Personal live account</span></div><button className="icon-button" title="Sign out" onClick={signOut}>↗</button></div></aside>
    <section className="main-content">
<div className={`go-banner go-${goState}`} role="status">{goState === 'stop' && !showStopScreen && <button type="button" className="button secondary go-reopen" onClick={() => setStopClosedAt(null)}>Show STOP screen</button>}{goState === 'done' && !showTargetScreen && <button type="button" className="button secondary go-reopen" onClick={() => setTargetClosedAt(null)}>Show reminder</button>}{goState === 'go' && todayPnl > 0 && <button type="button" className="button secondary go-reopen" onClick={lockInGreenDay}>Lock in my green day</button>}<div className="go-word">{goState === 'stop' ? 'STOP' : goState === 'done' ? 'DONE' : goState === 'wait' ? 'WAIT' : 'GO'}</div><div className="go-detail"><strong>{goState === 'stop' ? 'No more trades today' : goState === 'done' ? (targetReached ? 'Target reached. You are done for today.' : 'Green day locked in. You are done for today.') : goState === 'wait' ? `Cooldown: about ${cooldownMinutesLeft} min left` : 'You can trade. Stick to your plan.'}</strong><p>{goState === 'stop' ? stopReasons.join(' · ') + '. Close the platform and leave the room.' : goState === 'done' ? 'Close the platform. Do not size up to make more.' : goState === 'wait' ? `Step away from the screen. When it ends, your max size is ${lots(allowedContracts)} ${allowedContracts === 1 ? 'lot' : 'lots'}.` : `Max size ${lots(allowedContracts)} ${allowedContracts === 1 ? 'lot' : 'lots'} · ${tradesLeft} ${tradesLeft === 1 ? 'trade' : 'trades'} left · ${money(lossRoom)} of room before your loss limit`}</p>{quoteDay && (goState === 'go' || goState === 'wait') && <p className="go-quote">Remember {longDate(quoteDay.day)} ({money(quoteDay.pnl)}): “{quoteDay.notes[0]}”</p>}<p className="tiny">{todayEntryCount} of {tradeCap} trades today · Daily P&amp;L {money(todayPnl)}. This is a journal warning, not a broker lockout.</p></div></div>
<header className="topbar"><div><p className="eyebrow">PERSONAL LIVE ACCOUNT</p><h1>Your trading cockpit</h1></div><div className="summary-strip" aria-label="Account summary"><div className="summary-chip" title="Deposited − withdrawn + all logged trade P&L. Matches your broker only if every trade and cash movement is logged."><span>Equity</span><strong className={overallEquity >= 0 ? '' : 'negative-text'}>{money(overallEquity)}</strong></div><div className="summary-chip"><span>Deposited</span><strong>{money(totalDeposited)}</strong></div><div className="summary-chip"><span>Withdrawn</span><strong>{money(totalWithdrawn)}</strong></div><div className="summary-chip" title="All-time total of every logged trade"><span>Overall P&amp;L</span><strong className={totalPnl >= 0 ? 'positive-text' : 'negative-text'}>{money(totalPnl)}</strong></div></div><div className="topbar-right"><span className="date-pill">{new Date().toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' })}</span><button type="button" className="button primary" onClick={() => { if (!editingTradeId) setForm(f => ({ ...f, trade_date: todayLocal(), trade_time: nowTime() })); setShowForm(true); }}>{sessionLocked ? 'Session over · log a trade already taken' : '＋ Log a trade'}</button></div></header>
      {showForm && <section className="panel form-panel"><div className="panel-heading"><div><p className="eyebrow">JOURNAL ENTRY</p><h2>{editingTradeId ? "Edit trade" : "Log a trade"}</h2></div><button type="button" className="icon-button" onClick={cancelTradeEdit}>×</button></div>{!editingTradeId && form.trade_date === todayLocal() && !preDone && <div className="notice warning">You have not done today&apos;s pre-session check. <button type="button" className="text-button" onClick={() => openJournal(today, 'pre')}>Do it now</button></div>}{editingTradeId && trades.find(t => t.id === editingTradeId)?.reviewed === false && <div className="notice warning"><strong>Imported trade, not reviewed yet.</strong> Set the emotion, setup and confirmation honestly for how this trade really went, then press Update. That marks it as reviewed and adds it to your stats.</div>}{sessionLocked && <div className="notice danger-text">Your session is locked: {stopReasons.join(' · ')}. Do not place another trade. If you already took a trade, still log it below so the analysis stays complete. A trade for today logged now is marked <strong>taken after STOP</strong>.</div>}{!sessionLocked && cooldownMinutesLeft > 0 && <div className="notice warning">Cooldown: about {cooldownMinutesLeft} min left after your last loss. Step away from the screen. A trade for today logged now is marked <strong>taken during cooldown</strong>.</div>}<form onSubmit={addTrade} className="trade-form"><label>Date<input type="date" value={form.trade_date} onChange={e => setForm({ ...form, trade_date: e.target.value })} required/></label><label>Trade time<input type="time" value={form.trade_time} onChange={e => setForm({ ...form, trade_time: e.target.value })} required/></label><label>Exit date (optional)<input type="date" value={form.exit_date} min={form.trade_date} onChange={e => setForm({ ...form, exit_date: e.target.value })}/></label><label>Exit time (optional)<input type="time" value={form.exit_time} onChange={e => setForm({ ...form, exit_time: e.target.value })}/></label><label>Symbol<input value={form.symbol} onChange={e => setForm({ ...form, symbol: e.target.value })} required/></label><label>Direction<select value={form.direction} onChange={e => setForm({ ...form, direction: e.target.value as 'Long' | 'Short' })}><option>Long</option><option>Short</option></select></label><label>Lots traded<input type="number" min="0.01" step="0.01" value={form.contracts} onChange={e => setForm({ ...form, contracts: e.target.value })} placeholder={`Allowed now: ${lots(allowedContracts)}`} required/></label><label>Net P&L (CAD)<input type="number" step="0.01" value={form.pnl} onChange={e => setForm({ ...form, pnl: e.target.value })} placeholder="e.g. -125.50" required/></label>{formOversized && !editingTradeId && form.trade_date === todayLocal() && <p className="notice danger-text wide"><strong>Oversized.</strong> The size guard allows {lots(allowedContracts)} {allowedContracts === 1 ? 'lot' : 'lots'} right now{allowedContracts === 0 ? ' (session is locked)' : ''}. If you traded {lots(formContracts)}, this will be saved as a rule break.</p>}<label>Emotion at entry<select value={form.emotion} onChange={e => setForm({ ...form, emotion: e.target.value })}><option>Calm</option><option>FOMO</option><option>Impatient</option><option>Frustrated</option><option>Revenge / recovery</option><option>Overconfident</option><option>Bored</option><option>Anxious</option></select></label><div className="toggle-row"><label className="check-label"><input type="checkbox" checked={form.setup_valid} onChange={e => setForm({ ...form, setup_valid: e.target.checked })}/> My setup was valid</label><label className="check-label"><input type="checkbox" checked={form.confirmation_waited} onChange={e => setForm({ ...form, confirmation_waited: e.target.checked })}/> I waited for confirmation</label></div><label className="wide">Notes / what happened<textarea rows={3} value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} placeholder="What did you see? What were you feeling? Did you follow the plan?"/></label>{status && <p className="notice danger-text wide">{status}</p>}<div className="form-actions wide"><p className="tiny muted">Log each trade honestly, including rule-breaking trades. This journal does not connect to your broker.</p><div className="button-row"><button type="submit" className="button primary" disabled={saving}>{saving ? 'Saving…' : editingTradeId ? 'Update trade' : 'Save trade'}</button>{editingTradeId && <button type="button" className="button secondary" onClick={cancelTradeEdit}>Cancel edit</button>}</div></div></form></section>}
      {dayPopup && <section className="panel form-panel"><div className="panel-heading"><div><p className="eyebrow">{dayPopup}</p><h2>Trades on this day</h2></div><button type="button" className="icon-button" onClick={() => setDayPopup(null)} aria-label="Close">×</button></div>{status && <p className="notice">{status}</p>}{trades.filter(t => bookedDate(t) === dayPopup).map(t => <p key={t.id}>{t.symbol} · {t.direction} · {money(Number(t.pnl))} <button type="button" className="button secondary" onClick={() => editTrade(t)}>Edit</button> <button type="button" className="button secondary" disabled={saving} onClick={() => deleteTrade(t)}>Delete</button></p>)}<button type="button" className="button primary" onClick={() => newTradeOn(dayPopup)}>＋ Add a trade</button><div className="day-note"><strong>Notebook for this day</strong>{entries.filter(e => e.entry_date === dayPopup).length === 0 ? <p className="tiny muted">Nothing written for this day yet.</p> : entries.filter(e => e.entry_date === dayPopup).map(e => <EntryCard key={e.id} entry={e} onEdit={() => editEntry(e)} onDelete={() => deleteEntry(e)} />)}<button type="button" className="button secondary" onClick={() => openNotebook(dayPopup)}>✎ Write about this day</button><p className="tiny muted">What you write on red days is shown back to you on the STOP screen and at the top of the app.</p></div></section>}
      {importPreview && <section className="panel import-panel"><div className="panel-heading"><div><p className="eyebrow">IMPORT</p><h2>Review before importing</h2><p className="muted tiny">{importPreview.fileName}</p></div><button type="button" className="icon-button" onClick={() => setImportPreview(null)} aria-label="Cancel import">×</button></div><div className="import-stats"><div><strong>{importPreview.fresh.length}</strong><span>new trades</span></div><div><strong>{importPreview.duplicates}</strong><span>already in journal</span></div><div><strong>{importPreview.skipped}</strong><span>rows skipped</span></div><div><strong className={importPreview.fresh.reduce((a, t) => a + t.pnl, 0) >= 0 ? 'positive-text' : 'negative-text'}>{money(importPreview.fresh.reduce((a, t) => a + t.pnl, 0))}</strong><span>net P&amp;L to add</span></div></div>{importPreview.problems.length > 0 && <div className="notice danger-text">{importPreview.problems.slice(0, 5).map((m, i) => <p key={i}>{m}</p>)}</div>}{importPreview.fresh.length > 0 && <div className="table-wrap"><table><thead><tr><th>Entry</th><th>Exit</th><th>Symbol</th><th>Side</th><th>Lots</th><th>P&amp;L</th></tr></thead><tbody>{importPreview.fresh.slice(0, 8).map((t, i) => <tr key={i}><td>{t.trade_date} {t.trade_time ?? ''}</td><td>{t.exit_date ?? '—'} {t.exit_time ?? ''}</td><td>{t.symbol}</td><td>{t.direction}</td><td>{lots(t.contracts)}</td><td className={t.pnl >= 0 ? 'positive-text' : 'negative-text'}>{money(t.pnl)}</td></tr>)}</tbody></table></div>}{importPreview.fresh.length > 8 && <p className="muted tiny">Showing the first 8 of {importPreview.fresh.length}.</p>}<p className="muted tiny">Imported trades are saved to your login only. They are marked <strong>Needs review</strong> and kept out of your rule-following stats until you edit each one and set the emotion, setup and confirmation honestly. Imports do not trigger the oversize flag.</p><div className="import-actions"><button className="button" onClick={confirmImport} disabled={saving || importPreview.fresh.length === 0}>{saving ? 'Importing…' : `Import ${importPreview.fresh.length} trade${importPreview.fresh.length === 1 ? '' : 's'}`}</button><button className="button secondary" onClick={() => setImportPreview(null)}>Cancel</button></div></section>}
      {status && <div className="status-banner" role="status">{status}<button onClick={() => setStatus('')} aria-label="Dismiss">×</button></div>}
      {view === 'home' && <div className="view"><section className={`panel jr-today ${preDone ? '' : 'todo'}`}>
        {!preDone ? <><div><p className="eyebrow">BEFORE YOU OPEN YOUR PLATFORM</p><h2>Do your pre-session check</h2><p className="muted tiny">Two minutes: how you feel, four honest questions, and your decision for today. I do not need to make money today. I need to make sound decisions today.</p></div><button type="button" className="button primary" onClick={() => openJournal(today, 'pre')}>Start pre-session check</button></>
        : <><div><p className="eyebrow">TODAY&apos;S CHECK-IN</p><h2 className="jr-today-line"><DecisionPill d={todayJournal?.decision} />{todayJournal?.clarity != null && <span>Clarity {todayJournal.clarity}/10 · Energy {todayJournal.energy ?? '—'}/10</span>}</h2>
          {todayJournal?.decision === 'ready' && todayJournal.plan_setup && <p className="tiny">Plan: {todayJournal.plan_setup}</p>}
          {todayJournal?.decision === 'ready' && (planMaxLoss || planMaxTrades) && <p className="tiny muted">Today&apos;s limits: {money(Math.abs(limit))} max loss · {tradeCap} {tradeCap === 1 ? 'trade' : 'trades'}</p>}
          {commitmentFor(today) && <p className="tiny muted">This week you are practising: {commitmentFor(today)}</p>}</div>
          <div className="button-row">{todayTrades.length > 0 && !todayJournal?.post_completed_at ? <button type="button" className="button primary" onClick={() => openJournal(today, 'post')}>Do post-session review</button> : todayJournal?.post_completed_at ? <span className="tiny positive-text">Post-session review done ✓</span> : null}<button type="button" className="button secondary" onClick={() => openJournal(today, 'during')}>Write a note</button></div></>}
      </section></div>}
      {view === 'home' && <div id="calendar" className="view"><section className="panel calendar-panel"><div className="panel-heading calendar-heading"><div><p className="eyebrow">DAILY PERFORMANCE</p><h2>Trading calendar</h2><p className="muted tiny">Monthly P&amp;L: <strong className={monthPnl >= 0 ? 'positive-text' : 'negative-text'}>{money(monthPnl)}</strong> · {monthTrades.length} trades</p></div><div className="calendar-controls"><button type="button" className="button secondary" onClick={() => setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() - 1, 1))}>‹</button><strong>{calendarMonth.toLocaleDateString('en-CA', { month: 'long', year: 'numeric' })}</strong><button type="button" className="button secondary" onClick={() => setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1))}>›</button></div></div><div className="calendar-grid">{['Sun','Mon','Tue','Wed','Thu','Fri','Sat','Week'].map(d => <div key={d} className="calendar-weekday">{d}</div>)}{calendarWeeks.map((week, w) => { const ws = weekSummary(week, bookedTrades); return <Fragment key={`week-${w}`}>{week.map((day, i) => day ? <button type="button" key={day} onClick={() => openDay(day)} className={`calendar-day ${selectedDay === day ? 'selected' : ''} ${bookedTrades.some(t => t.trade_date === day) ? (dayPnl(day) >= 0 ? 'profit-day' : 'loss-day') : ''}`}><span>{Number(day.slice(-2))}</span>{bookedTrades.some(t => t.trade_date === day) && <strong>{money(dayPnl(day))}</strong>}</button> : <div key={`blank-${w}-${i}`} className="calendar-empty" />)}<div className={`calendar-week ${ws.trades ? (ws.pnl >= 0 ? 'profit-day' : 'loss-day') : ''}`}><span>Week {w + 1}</span>{ws.trades > 0 ? <><strong>{money(ws.pnl)}</strong><small>{ws.trades} {ws.trades === 1 ? 'trade' : 'trades'} · {ws.tradedDays} {ws.tradedDays === 1 ? 'day' : 'days'}</small></> : <small>No trades</small>}</div></Fragment>; })}</div><div className="selected-day-detail"><h3>{new Date(`${selectedDay}T12:00:00`).toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</h3>{selectedDayTrades.length ? <><p className={dayPnl(selectedDay) >= 0 ? 'positive-text' : 'negative-text'}>Daily P&amp;L: <strong>{money(dayPnl(selectedDay))}</strong></p><ul>{selectedDayTrades.map(t => <li key={t.id}>{t.trade_time ? `${t.trade_time.slice(0, 5)} · ` : ''}{t.symbol} · {t.direction} · <strong className={Number(t.pnl) >= 0 ? 'positive-text' : 'negative-text'}>{money(Number(t.pnl))}</strong> · {t.emotion}</li>)}</ul></> : <p className="muted tiny">No trades logged for this date.</p>}</div></section></div>}
      {view === 'home' && <div className="view"><PerformanceCharts days={chartDays} today={today} /></div>}
      {view === 'daily' && <div id="daily" className="view"><h1 className="view-title">Daily journal</h1><section className="panel">
        <SessionJournalView date={journalDate} today={today} onDateChange={d => { setJournalDate(d); if (!nbEditingId) setNbForm(emptyEntry(d)); }} saved={sessionJournals.find(j => j.journal_date === journalDate) ?? null}
          yesterdayLesson={lessonBefore(journalDate)} weekCommitment={commitmentFor(journalDate)} facts={dayFacts(journalDate)} baseMaxLoss={Math.abs(baseLimit)} baseMaxTrades={baseTradeCap}
          saving={saving} onSave={saveJournal} history={sessionJournals} pnlFor={pnlFor} tab={journalTab} onTabChange={setJournalTab}
          duringCount={entries.filter(e => e.entry_date === journalDate).length}
          duringContent={<>
        <form className="nb-form" onSubmit={submitNotebook}>
          <div className="nb-row"><label>Time<input type="time" value={nbForm.entry_time} onChange={e => setNbForm({ ...nbForm, entry_time: e.target.value })}/></label></div>
          <div className="nb-moods" role="radiogroup" aria-label="Mood">{MOODS.map(m => <button type="button" key={m.value} role="radio" aria-checked={nbForm.mood === m.value} className={`nb-mood ${nbForm.mood === m.value ? 'selected' : ''}`} onClick={() => setNbForm({ ...nbForm, mood: m.value })}><span>{m.face}</span>{m.label}</button>)}</div>
          <div className="nb-tags">{usedTags.map(t => <button type="button" key={t} className={`nb-tag ${nbForm.tags.includes(t) ? 'selected' : ''}`} aria-pressed={nbForm.tags.includes(t)} onClick={() => setNbForm({ ...nbForm, tags: nbForm.tags.includes(t) ? nbForm.tags.filter(x => x !== t) : [...nbForm.tags, t] })}>{t}</button>)}</div>
          <label>Your own tags (optional, separate with commas)<input value={nbForm.custom} onChange={e => setNbForm({ ...nbForm, custom: e.target.value })} placeholder="e.g. Work deadline, Skipped breakfast"/></label>
          <label>What are you feeling? What is going on?<textarea rows={4} value={nbForm.body} onChange={e => setNbForm({ ...nbForm, body: e.target.value })} placeholder="Write it the way it is. e.g. Took a loss at 9:40 and wanted it back straight away. Hands shaking. Went back in three times."/></label>
          <div className="button-row"><button className="button primary" disabled={saving}>{saving ? 'Saving…' : nbEditingId ? 'Update entry' : 'Save note'}</button>{nbEditingId && <button type="button" className="button secondary" onClick={() => { setNbEditingId(null); setNbForm(emptyEntry()); }}>Cancel edit</button>}</div>
        </form>
        {entries.filter(e => e.entry_date === journalDate).length === 0 ? <p className="muted tiny">No notes for this day yet.</p> : <div className="nb-list">{entries.filter(e => e.entry_date === journalDate).sort((a, b) => (a.entry_time ?? '').localeCompare(b.entry_time ?? '')).map(e => <EntryCard key={e.id} entry={e} onEdit={() => editEntry(e)} onDelete={() => deleteEntry(e)} />)}</div>}
          </>} />
      </section></div>}
      {view === 'weekly' && <div id="weekly" className="view"><h1 className="view-title">Weekly review</h1><section className="panel">
        <WeeklyReviewView weekStart={reviewWeek} thisWeek={weekStartOf(today)} onWeekChange={setReviewWeek} saved={weeklyReviews.find(w => w.week_start === reviewWeek) ?? null}
          stats={weekStats(reviewWeek, sessionJournals, journalTrades)} lastCommitment={commitmentFor(reviewWeek)} saving={saving} onSave={saveWeekly} history={weeklyReviews} />
      </section></div>}
      {view === 'archive' && <div id="archive" className="view"><h1 className="view-title">Journal archive</h1><section className="panel">
        <p className="muted tiny">Every day you traded or wrote, newest first: your check-in, notes during the day and post-session review together. {seasonStart && `Days before your fresh start (${seasonStart}) are kept here too.`}</p>
        <JournalArchive days={archiveDays} weekly={weeklyReviews} seasonStart={seasonStart} onOpen={d => openJournal(d, 'pre')} />
      </section>
      <section className="panel"><h2 className="view-subtitle">Insights from your journal</h2>
        <ReportTable title="What your check-ins say about your trading" rows={readiness} note="Trading days grouped by what you wrote that morning and after the session. A day can be in several groups. Groups with fewer than 3 days are low sample: these are patterns, not proof." />
        <h3 className="report-subtitle">What goes with your good and bad days</h3>
        <p className="muted tiny">Only days with both a notebook entry and at least one trade count. A day's mood is the average of that day's entries. Groups with fewer than {MIN_DAYS} days are marked low sample. These line up patterns from your history, they do not prove what caused what.</p>
        {nbDays.length === 0 ? <p className="muted tiny">Write in the notebook on days you trade and this fills in.</p> : <div className="report-grid"><NotebookTable title="By mood" rows={moodReport} /><NotebookTable title="By tag (worst days first)" rows={tagReport} showVs /></div>}
      </section></div>}
      {view === 'tilt' && <div id="tilt" className="view"><h1 className="view-title">Days to remember</h1><section className="panel tilt-panel"><div className="panel-heading"><div><p className="eyebrow">YOUR OWN WORST DAYS</p><h2>Days to remember</h2><p className="muted tiny">Your biggest losing days and what you wrote about them. Click a day to write how it felt. These are shown to you when the app tells you to stop.</p></div><span className="panel-icon">!</span></div>{rememberedDays.length === 0 ? <p className="muted">No losing days logged yet.</p> : <div className="tilt-list">{rememberedDays.map(d => <button type="button" key={d.day} className="tilt-row" onClick={() => openDay(d.day)}><span className="tilt-row-pnl negative-text">{money(d.pnl)}</span><span className="tilt-row-body"><strong>{longDate(d.day)} · {d.trades} {d.trades === 1 ? 'trade' : 'trades'}</strong>{d.notes.length ? d.notes.slice(0, 2).map((n, i) => <em key={i}>“{n}”</em>) : <span className="muted">Nothing written yet. Click to write what this day felt like.</span>}</span></button>)}</div>}<div className="account-summary-grid report-stats"><div className="account-stat"><span>Days you broke your limits</span><strong className={brokenDays.pnl < 0 ? 'negative-text' : ''}>{brokenDays.days}</strong><small>More than {tradeCap} trades, or lost more than {money(Math.abs(limit))}, judged by your current rules</small></div><div className="account-stat"><span>Result on those days</span><strong className={brokenDays.pnl >= 0 ? 'positive-text' : 'negative-text'}>{money(brokenDays.pnl)}</strong><small>{brokenDays.tradesOverCap} trades taken past your cap</small></div><div className="account-stat"><span>Trades taken after STOP / in cooldown</span><strong>{lockedTrades.length}</strong><small>Logged while the app said stop or wait</small></div><div className="account-stat"><span>Result of those trades</span><strong className={lockedPnl >= 0 ? 'positive-text' : 'negative-text'}>{money(lockedPnl)}</strong><small>What ignoring the screen has cost or made</small></div></div></section></div>}
      {view === 'risk' && <div id="risk" className="view"><h1 className="view-title">Risk guardrails</h1><section className="panel settings-panel"><div className="panel-heading"><div><p className="eyebrow">PRE-COMMITMENT</p><h2>Your risk guardrails</h2><p className="muted">Set your limits and goal for the day before you trade.</p></div><span className="panel-icon">⛨</span></div><form className="settings-form" onSubmit={saveSettings}><label>Maximum daily loss (CAD)<input type="number" min="1" step="1" value={dailyLimit} onChange={e => setDailyLimit(e.target.value)} required/></label><label>Maximum trades per day (1–{MAX_TRADES_ALLOWED})<input type="number" min="1" max={MAX_TRADES_ALLOWED} step="1" value={maxTrades} onChange={e => setMaxTrades(e.target.value)} required/></label><label>Normal size (lots)<input type="number" min="0.01" max="100" step="0.01" value={baseContracts} onChange={e => setBaseContracts(e.target.value)} required/></label><label>Daily goal<select value={goalMode} onChange={e => { const m = e.target.value as GoalMode; setGoalMode(m); if (m === 'percent' && !goalValue) setGoalValue(String(COMPOUND_PERCENT)); }}><option value="none">No daily goal</option><option value="amount">Fixed amount per day</option><option value="percent">Compounding: % of my balance</option></select></label>{goalMode !== 'none' && <label>{goalMode === 'percent' ? 'Daily goal (% of balance)' : 'Daily goal (CAD)'}<input type="number" min="0.01" max={goalMode === 'percent' ? 100 : undefined} step="0.01" value={goalValue} onChange={e => setGoalValue(e.target.value)} placeholder={goalMode === 'percent' ? 'e.g. 5' : 'e.g. 150'} required/></label>}<button className="button secondary" disabled={saving}>{saving ? 'Saving…' : 'Save my limits'}</button></form>{goalMode === 'percent' && Number(goalValue) > 10 && <p className="notice warning"><strong>That is a high daily goal.</strong> Compounding at {Number(goalValue)}% a day is very hard to sustain, and chasing a big target is a common reason people size up and break their rules. Most traders set a much smaller goal. It is your choice.</p>}<p className="tiny muted">Daily goal: choose none, a fixed amount you type in, or compounding (a percent of your live balance, so the goal grows as the account does). When you hit the goal, the session locks and the banner says DONE. Compounding is optional, and the percent is up to you.</p><p className="tiny muted">Size rules: after a loss your size can only go down (to half of normal, and never above the trade that just lost). {MAX_CONSECUTIVE_LOSSES} losses in a row, hitting your target, or giving back {Math.round(GIVE_BACK_FRACTION * 100)}% of the day&apos;s peak profit locks the session. A {COOLDOWN_MINUTES}-minute cooldown follows every loss.</p><p className="notice warning"><strong>Important:</strong> These are journal-side warnings and entry-form guardrails, not a broker-level lockout. They cannot prevent you from placing trades in your trading platform. For stronger protection, configure any available broker-side limits and stop live trading if you cannot reliably stop.</p></section></div>}
      {view === 'capital' && <div id="capital" className="view"><h1 className="view-title">Capital &amp; cash flow</h1><section className="panel fresh-panel"><div className="panel-heading"><div><p className="eyebrow">NEW SEASON</p><h2 className="fresh-title">Fresh start</h2><p className="muted tiny">Start counting from a clean slate, for example on January 1. From that date your equity, P&amp;L, stats, calendar, charts and trade history count from zero. <strong>Nothing is deleted:</strong> older days and every journal note stay in the Journal archive, and your worst days still appear on the STOP screen as reminders. You can undo it at any time.</p></div></div>
        {seasonStart ? <>{seasonStart > today && <p className="notice danger-text">Your fresh start is set to a future date ({longDate(seasonStart)}), so today&apos;s trades and deposits are hidden until then. To start from today, click Undo fresh start, pick today&apos;s date and start fresh again.</p>}<div className="fresh-on"><p>Counting from <strong>{longDate(seasonStart)}</strong>. {allTrades.length - trades.length} older {allTrades.length - trades.length === 1 ? 'trade is' : 'trades are'} kept in the archive{allCash.length - cashMovements.length > 0 ? `, and ${allCash.length - cashMovements.length} older ${allCash.length - cashMovements.length === 1 ? 'deposit/withdrawal is' : 'deposits/withdrawals are'} not counted` : ''}.</p><button type="button" className="button secondary" disabled={saving} onClick={() => { if (window.confirm('Remove the fresh start and count all your history again?')) void setFreshStart(null); }}>Undo fresh start</button></div>
        {needsOpeningBalance && <div className="fresh-form fresh-opening"><label>Opening balance on {longDate(seasonStart)}<input type="number" min="0" step="0.01" value={openingBalance} onChange={e => setOpeningBalance(e.target.value)} placeholder="Your broker balance before that day's first trade" /><small className="muted">No deposit is recorded since your fresh start, so equity starts at $0. Add your starting balance here.</small></label><button type="button" className="button primary" disabled={saving || !(Number(openingBalance) > 0)} onClick={() => void addOpeningBalance()}>Save opening balance</button></div>}
        {status && <p className="notice inline-status" role="status">{status}</p>}</>
        : <div className="fresh-form"><label>Start fresh from<input type="date" value={freshDate} onChange={e => setFreshDate(e.target.value)} /></label><label>Account balance on that day (optional)<input type="number" min="0" step="0.01" value={openingBalance} onChange={e => setOpeningBalance(e.target.value)} placeholder="e.g. 10000" /><small className="muted">Recorded as an opening deposit so your equity starts right.</small></label><button type="button" className="button primary" disabled={saving || !freshDate} onClick={() => void setFreshStart(freshDate)}>Start fresh from this date</button></div>}
      </section><section className="account-summary panel"><div className="panel-heading"><div><p className="eyebrow">ACCOUNT PERFORMANCE</p><h2>Capital & cash flow</h2></div></div><div className="account-summary-grid"><div className="account-stat"><span>Trading P&amp;L</span><strong className={totalPnl >= 0 ? 'positive-text' : 'negative-text'}>{money(totalPnl)}</strong><small>Sum of logged trade results</small></div><div className="account-stat"><span>Total deposited</span><strong>{money(totalDeposited)}</strong><small>All recorded deposits</small></div><div className="account-stat"><span>Total withdrawn</span><strong>{money(totalWithdrawn)}</strong><small>All recorded withdrawals</small></div><div className="account-stat"><span>Deposited after red days</span><strong className={depositedAfterLoss > 0 ? 'negative-text' : ''}>{money(depositedAfterLoss)}</strong><small>{depositsAfterLossCount} {depositsAfterLossCount === 1 ? 'deposit' : 'deposits'} made on a losing day</small></div><div className="account-stat"><span>Net contributions</span><strong>{money(netContributions)}</strong><small>Deposits minus withdrawals</small></div><div className="account-stat"><span>Current account equity</span><strong>{money(equityValue)}</strong><small>Deposits − withdrawals + logged trades</small></div><div className="account-stat"><span>Net result vs. capital</span><strong className={netResultVsCapital >= 0 ? 'positive-text' : 'negative-text'}>{money(netResultVsCapital)}</strong><small>Equity minus net contributions (your trading P&amp;L)</small></div></div><p className="tiny muted">Equity is calculated for you: deposits, minus withdrawals, plus every logged trade. It matches your broker balance as long as every trade and cash movement is logged (importing your trade report fills the gaps).</p></section></div>}
      {view === 'cash' && <div id="cash" className="view"><h1 className="view-title">Deposits &amp; withdrawals</h1><section className="panel cash-panel"><div className="panel-heading"><div><p className="eyebrow">ACCOUNT ACTIVITY</p><h2>Deposits &amp; withdrawals</h2></div></div><form className="cash-form" onSubmit={saveCashMovement}><label>Type<select value={cashForm.movement_type} onChange={e => setCashForm({ ...cashForm, movement_type: e.target.value as 'deposit' | 'withdrawal' })}><option value="deposit">Deposit</option><option value="withdrawal">Withdrawal</option></select></label><label>Date<input type="date" value={cashForm.movement_date} onChange={e => setCashForm({ ...cashForm, movement_date: e.target.value })} required /></label><label>Amount (CAD)<input type="number" min="0.01" step="0.01" value={cashForm.amount} onChange={e => setCashForm({ ...cashForm, amount: e.target.value })} placeholder="0.00" required /></label><label>Notes (optional)<input value={cashForm.notes} onChange={e => setCashForm({ ...cashForm, notes: e.target.value })} placeholder="e.g. monthly funding" /></label>{seasonStart && cashForm.movement_date < seasonStart && <p className="notice danger-text wide">This date is before your fresh start ({longDate(seasonStart)}), so it would not be counted. Pick {longDate(seasonStart)} or later.</p>}{isOpeningDeposit && <p className="notice wide">This first deposit since your fresh start will be saved as your <strong>opening balance</strong>.</p>}{cashEditingId && <p className="notice wide">Editing a {cashForm.movement_type}. Change it and press Save changes.</p>}{!cashEditingId && redDayDeposit && <div className="notice danger-text wide"><strong>Pause. Today is {money(todayPnl)}.</strong> Money added to chase back a losing day is the pattern this app is here to break. Money in the account does not change the market, and the bills still need paying. Walk away for {COOLDOWN_MINUTES} minutes before depositing.<label className="check-label"><input type="checkbox" checked={depositAck} onChange={e => setDepositAck(e.target.checked)} /> I understand this will be logged as a deposit after a losing day</label></div>}<div className="button-row"><button className="button primary" disabled={saving}>{saving ? 'Saving…' : cashEditingId ? 'Save changes' : 'Add movement'}</button>{cashEditingId && <button type="button" className="button secondary" onClick={() => { setCashEditingId(null); setCashForm({ movement_date: todayLocal(), movement_type: 'deposit', amount: '', notes: '' }); }}>Cancel</button>}</div>{status && <p className="notice wide inline-status" role="status">{status}</p>}</form><div className="cash-table-wrap"><table><thead><tr><th>Date</th><th>Type</th><th>Amount</th><th>Notes</th><th>Actions</th></tr></thead><tbody>{cashMovements.length ? cashMovements.map(m => <tr key={m.id}><td>{dateLabel(m.movement_date)}</td><td>{m.movement_type === 'deposit' ? 'Deposit' : 'Withdrawal'}</td><td className={m.movement_type === 'deposit' ? 'positive-text' : 'negative-text'}>{m.movement_type === 'deposit' ? '+' : '−'}{money(Number(m.amount))}</td><td>{m.notes || '—'}{m.after_loss_day && <span className="low-sample">after a red day</span>}</td><td className="cash-actions"><button type="button" className="text-button" onClick={() => editCashMovement(m)}>Edit</button><button type="button" className="text-button" disabled={saving} onClick={() => deleteCashMovement(m)}>Delete</button></td></tr>) : <tr><td colSpan={5} className="muted">No deposits or withdrawals recorded yet.</td></tr>}</tbody></table></div></section></div>}
      {view === 'overview' && <div id="overview" className="view"><h1 className="view-title">Overview stats</h1><section className="metric-grid"><Metric label="Net P&L · all logged trades" value={money(totalPnl)} tone={totalPnl >= 0 ? 'positive' : 'negative'} note={`${trades.length} trades recorded`}/><Metric label="Green / red days" value={`${winDays} / ${redDays}`} note="Days with a non-zero net result"/><Metric label="Average winning trade" value={money(avgWin)} tone="positive" note={`${wins.length} winning trades`}/><Metric label="Average losing trade" value={money(avgLoss)} tone="negative" note={`${losses.length} losing trades`}/></section></div>}
      {view === 'analysis' && <div id="analysis" className="view"><h1 className="view-title">Behavior analysis</h1><section className="analysis-grid"><div className="panel"><div className="panel-heading"><div><p className="eyebrow">PROCESS OVER P&L</p><h2>Rule-following breakdown</h2></div><span className="panel-icon">⌁</span></div><div className="comparison"><div className="comparison-row"><div><span className="legend-dot gold"/> <span>Compliant trades</span></div><strong className={compliantPnl >= 0 ? 'positive-text' : 'negative-text'}>{money(compliantPnl)}</strong></div><div className="bar-track"><div className="bar-fill gold-fill" style={{ width: `${trades.length ? compliantTrades.length / trades.length * 100 : 0}%` }}/></div>{unreviewedCount > 0 && <p className="muted tiny">{unreviewedCount} imported {unreviewedCount === 1 ? 'trade' : 'trades'} not reviewed yet {unreviewedCount === 1 ? 'is' : 'are'} not counted here.</p>}<p className="muted tiny">{compliantTrades.length} trades where setup was valid and confirmation was respected</p><div className="comparison-row"><div><span className="legend-dot red"/> <span>Rule-breaking trades</span></div><strong className={ruleBreakPnl >= 0 ? 'positive-text' : 'negative-text'}>{money(ruleBreakPnl)}</strong></div><div className="bar-track"><div className="bar-fill red-fill" style={{ width: `${trades.length ? ruleBreakTrades.length / trades.length * 100 : 0}%` }}/></div><p className="muted tiny">{ruleBreakTrades.length} trades with an invalid setup, missing confirmation, oversized entry, or taken after STOP / in cooldown</p></div><div className="insight-box"><span className="insight-star">✦</span><p>{trades.length ? `You have logged ${trades.length} trades. Keep logging every trade so we can compare compliant execution with impulsive entries over time.` : 'Your first goal is to build a complete record. Log wins, losses, and rule-breaking trades—not just the memorable ones.'}</p></div></div>
      <div className="panel"><div className="panel-heading"><div><p className="eyebrow">BEHAVIORAL SIGNALS</p><h2>What may be costing you</h2></div><span className="panel-icon">◎</span></div><div className="signal-list"><Signal label="FOMO / early entry" value={reviewedTrades.filter(t => t.emotion === 'FOMO' || !t.confirmation_waited).length} total={reviewedTrades.length} color="red"/><Signal label="Invalid setup" value={reviewedTrades.filter(t => !t.setup_valid).length} total={reviewedTrades.length} color="gold"/><Signal label="Oversized trades" value={reviewedTrades.filter(t => t.size_rule_broken).length} total={reviewedTrades.length} color="red"/><Signal label="Recovery / revenge" value={reviewedTrades.filter(t => t.emotion === 'Revenge / recovery').length} total={reviewedTrades.length} color="red"/><Signal label={`Trades beyond your cap of ${tradeCap}`} value={reviewedTrades.filter(t => { const sameDay = trades.filter(x => x.trade_date === t.trade_date).sort(byTradeOrder); return sameDay.findIndex(x => x.id === t.id) >= tradeCap; }).length} total={reviewedTrades.length} color="red"/><Signal label="Taken after STOP / in cooldown" value={lockedTrades.length} total={trades.length} color="red"/></div>{unreviewedCount > 0 && <p className="notice warning">{unreviewedCount} imported {unreviewedCount === 1 ? 'trade is' : 'trades are'} not reviewed yet and {unreviewedCount === 1 ? 'is' : 'are'} left out of these numbers. <button type="button" className="text-button" onClick={() => { setFilter('review'); setView('journal'); }}>Review them</button></p>}<p className="tiny muted signal-foot">These are descriptive counts, not diagnoses or proof of causation. More complete logging improves the analysis.</p></div></section></div>}
      {view === 'patterns' && <div id="patterns" className="view"><h1 className="view-title">Pattern reports</h1><section className="panel patterns-panel"><div className="panel-heading"><div><p className="eyebrow">WHEN AND WHY IT GOES WRONG</p><h2>Pattern reports</h2><p className="muted tiny">Built from your logged trades. Rows with fewer than {MIN_SAMPLE} trades are marked low sample: treat them as a hint, not a rule.</p></div><span className="panel-icon">◔</span></div>{trades.length === 0 ? <p className="muted">Log some trades and your patterns will show up here.</p> : <><div className="report-grid"><BucketTable title="By time of day" rows={hourReport.buckets} note={hourReport.untimed > 0 ? `${hourReport.untimed} ${hourReport.untimed === 1 ? 'trade has' : 'trades have'} no time and ${hourReport.untimed === 1 ? 'is' : 'are'} left out.` : undefined} /><BucketTable title="By trade number in the day" rows={tradeNumberReport} /></div><h3 className="report-subtitle">How long you hold trades</h3>{holdReport.buckets.length === 0 ? <p className="muted tiny">Log an exit date and time on your trades to see how holding time affects your results.</p> : <><div className="report-grid"><BucketTable title="By time held" rows={holdReport.buckets} note={holdReport.missing > 0 ? `${holdReport.missing} ${holdReport.missing === 1 ? 'trade has' : 'trades have'} no exit logged and ${holdReport.missing === 1 ? 'is' : 'are'} left out.` : undefined} /><HoldCompareCard winners={holdCompare.winners} losers={holdCompare.losers} /></div></>}<h3 className="report-subtitle">After a green day vs after a red day</h3><div className="report-grid"><DayAfterCard group={dayAfterReport.afterGreen} /><DayAfterCard group={dayAfterReport.afterRed} /></div><p className="tiny muted signal-foot">{dayAfterReport.afterGreen.days >= MIN_SAMPLE && dayAfterReport.afterRed.days >= MIN_SAMPLE ? (dayAfterReport.afterGreen.avgDayPnl < dayAfterReport.afterRed.avgDayPnl ? 'Your average day after a green day is lower than after a red day. That fits the pattern of giving wins back, but it is a description of your history, not proof of why.' : 'Your average day after a green day is not lower than after a red day so far.') : `Needs at least ${MIN_SAMPLE} days in each group before this comparison means much.`} A flat day counts as neither.</p></>}</section></div>}
      {view === 'journal' && <div id="journal" className="view"><h1 className="view-title">Trade history</h1><section className="panel journal-panel"><div className="panel-heading journal-heading"><div><p className="eyebrow">YOUR RECORD</p><h2>Trade history</h2></div><div className="journal-actions"><label className="button secondary export-button import-button">Import trades<input type="file" accept=".csv,.txt,text/csv" onChange={chooseImportFile} hidden/></label><button className="button secondary export-button" onClick={exportCSV} disabled={trades.length === 0}>Export CSV</button><div className="filter-tabs"><button className={filter === 'all' ? 'selected' : ''} onClick={() => setFilter('all')}>All</button><button className={filter === 'compliant' ? 'selected' : ''} onClick={() => setFilter('compliant')}>Compliant</button><button className={filter === 'rulebreak' ? 'selected' : ''} onClick={() => setFilter('rulebreak')}>Rule breaks</button>{unreviewedCount > 0 && <button className={filter === 'review' ? 'selected' : ''} onClick={() => setFilter('review')}>Needs review ({unreviewedCount})</button>}</div></div></div>{loading ? <p className="muted">Loading trades…</p> : shownTrades.length === 0 ? <div className="empty-state"><div className="empty-icon">▤</div><h3>No trades here yet</h3><p>Once you log trades, this table will help you identify patterns.</p></div> : <div className="table-wrap"><table><thead><tr><th>Date</th><th>Time</th><th>Exit</th><th>Held</th><th>Symbol</th><th>Direction</th><th>Lots</th><th>P&L</th><th>Emotion</th><th>Execution</th><th>Notes</th><th>Actions</th></tr></thead><tbody>{shownTrades.map(t => <tr key={t.id}><td>{dateLabel(t.trade_date)}</td><td>{t.trade_time ? t.trade_time.slice(0, 5) : '—'}</td><td>{t.exit_date ? `${dateLabel(t.exit_date)}${t.exit_time ? ' ' + t.exit_time.slice(0, 5) : ''}` : '—'}</td><td>{holdLabel(t)}</td><td className="symbol-cell">{t.symbol}</td><td>{t.direction}</td><td>{t.contracts != null ? lots(Number(t.contracts)) : '—'}</td><td className={Number(t.pnl) >= 0 ? 'positive-text' : 'negative-text'}>{money(Number(t.pnl))}</td><td><span className={`emotion-chip ${t.emotion === 'FOMO' || t.emotion === 'Revenge / recovery' ? 'emotion-risk' : ''}`}>{t.emotion}</span></td><td><span className={`execution-pill ${needsReview(t) ? 'execution-review' : compliant(t) ? 'execution-good' : 'execution-bad'}`}>{needsReview(t) ? 'Needs review' : compliant(t) ? 'Followed' : t.broke_lock === 'stop' ? 'After STOP' : t.broke_lock === 'cooldown' ? 'In cooldown' : t.broke_lock === 'after-target' ? 'After done' : t.size_rule_broken && t.setup_valid && t.confirmation_waited ? 'Oversized' : 'Rule break'}</span></td><td className="notes-cell" title={t.notes}>{t.notes || '—'}</td><td><button type="button" className="button secondary" onClick={() => editTrade(t)}>{needsReview(t) ? 'Review' : 'Edit'}</button> <button type="button" className="button secondary" disabled={saving} onClick={() => deleteTrade(t)}>Delete</button></td></tr>)}</tbody></table></div>}</section></div>}
      <footer className="footer-note">TRADE DISCIPLINE <span>·</span> Process first. Risk always.</footer>
    </section>
  </main>;
}

function Metric({ label, value, tone, note }: { label: string; value: string; tone?: 'positive' | 'negative'; note: string }) {
  return <div className="metric-card"><p>{label}</p><strong className={tone === 'positive' ? 'positive-text' : tone === 'negative' ? 'negative-text' : ''}>{value}</strong><span>{note}</span></div>;
}
function Signal({ label, value, total, color }: { label: string; value: number; total: number; color: 'red' | 'gold' }) {
  return <div className="signal"><div className="signal-top"><span>{label}</span><strong>{value}</strong></div><div className="bar-track"><div className={`bar-fill ${color === 'red' ? 'red-fill' : 'gold-fill'}`} style={{ width: `${total ? Math.min(100, value / total * 100) : 0}%` }}/></div></div>;
}

function BucketTable({ title, rows, note }: { title: string; rows: Bucket[]; note?: string }) {
  const solid = rows.filter(r => r.trades >= MIN_SAMPLE);
  const best = solid.length > 1 ? solid.reduce((a, b) => (b.avg > a.avg ? b : a)) : null;
  const worst = solid.length > 1 ? solid.reduce((a, b) => (b.avg < a.avg ? b : a)) : null;
  return <div className="report-block"><h3 className="report-subtitle">{title}</h3>{rows.length === 0 ? <p className="muted tiny">Nothing to show yet.</p> : <div className="table-wrap"><table className="report-table"><thead><tr><th>Group</th><th>Trades</th><th>Win rate</th><th>Avg / trade</th><th>Total</th></tr></thead><tbody>{rows.map(r => <tr key={r.label}><td>{r.label}{r.trades < MIN_SAMPLE && <span className="low-sample">low sample</span>}</td><td>{r.trades}</td><td>{Math.round(r.winRate)}%</td><td className={r.avg >= 0 ? 'positive-text' : 'negative-text'}>{money(r.avg)}</td><td className={r.pnl >= 0 ? 'positive-text' : 'negative-text'}>{money(r.pnl)}</td></tr>)}</tbody></table></div>}<p className="tiny muted">{best && worst && best !== worst ? `Best so far: ${best.label} (${money(best.avg)} per trade). Weakest: ${worst.label} (${money(worst.avg)} per trade).` : rows.length ? `Needs at least ${MIN_SAMPLE} trades in two or more rows before it picks a best and a weakest.` : ''} {note}</p></div>;
}
function DayAfterCard({ group }: { group: DayGroup }) {
  return <div className="report-block"><h3 className="report-subtitle">{group.label}</h3>{group.days === 0 ? <p className="muted tiny">No days to compare yet.</p> : <div className="account-summary-grid report-stats"><div className="account-stat"><span>Days</span><strong>{group.days}</strong><small>{group.greenDays} finished green</small></div><div className="account-stat"><span>Avg day P&amp;L</span><strong className={group.avgDayPnl >= 0 ? 'positive-text' : 'negative-text'}>{money(group.avgDayPnl)}</strong><small>Total {money(group.totalPnl)}</small></div><div className="account-stat"><span>Avg trades / day</span><strong>{group.avgTrades.toFixed(1)}</strong><small>{group.days < MIN_SAMPLE ? 'low sample' : 'enough days to compare'}</small></div></div>}</div>;
}

function HoldCompareCard({ winners, losers }: { winners: HoldSummary; losers: HoldSummary }) {
  const enough = winners.n >= MIN_SAMPLE && losers.n >= MIN_SAMPLE;
  let verdict = `Needs at least ${MIN_SAMPLE} winning and ${MIN_SAMPLE} losing trades with an exit logged before this means much.`;
  if (enough) {
    if (losers.avgMinutes > winners.avgMinutes * 1.25) verdict = `You hold losing trades longer than winning ones (${formatMinutes(losers.avgMinutes)} vs ${formatMinutes(winners.avgMinutes)} on average). Holding losers while cutting winners short is a common pattern. This describes your history, not why it happens.`;
    else if (winners.avgMinutes > losers.avgMinutes * 1.25) verdict = `You hold winning trades longer than losing ones (${formatMinutes(winners.avgMinutes)} vs ${formatMinutes(losers.avgMinutes)} on average), so you are cutting losers faster than winners. That is generally considered a good habit.`;
    else verdict = `You hold winners and losers for about the same time (${formatMinutes(winners.avgMinutes)} vs ${formatMinutes(losers.avgMinutes)} on average).`;
  }
  return <div className="report-block"><h3 className="report-subtitle">Winners vs losers: time held</h3><div className="account-summary-grid report-stats"><div className="account-stat"><span>Winning trades</span><strong className="positive-text">{winners.n ? formatMinutes(winners.avgMinutes) : '—'}</strong><small>{winners.n} trades · median {winners.n ? formatMinutes(winners.medianMinutes) : '—'}</small></div><div className="account-stat"><span>Losing trades</span><strong className="negative-text">{losers.n ? formatMinutes(losers.avgMinutes) : '—'}</strong><small>{losers.n} trades · median {losers.n ? formatMinutes(losers.medianMinutes) : '—'}</small></div></div><p className="tiny muted">{verdict}</p></div>;
}

type Remembered = DayResult & { notes: string[] };
type TiltProps = {
  mode: 'stop' | 'wait' | 'target' | 'green'; reasons: string[]; selfStopped?: boolean; target?: number | null;
  giveBacks?: (GiveBack & { notes: string[] })[]; whileGreen?: { trades: number; pnl: number; days: number }; onLockIn?: () => void; todayPnl: number; todayCount: number; minutesLeft: number; maxSize: string;
  remembered: Remembered[]; broken: { days: number; pnl: number; tradesOverCap: number }; saving: boolean;
  onSaveNote: (text: string, mood: number) => Promise<boolean>; onClose: () => void;
};

/** Full-screen takeover. STOP: huge red, your worst days in your own words, type a phrase to close. WAIT: the cooldown after a loss. */
function TiltScreen({ mode, reasons, todayPnl, todayCount, minutesLeft, maxSize, remembered, broken, saving, onSaveNote, onClose, selfStopped, target, giveBacks = [], whileGreen, onLockIn }: TiltProps) {
  const [typed, setTyped] = useState('');
  const [note, setNote] = useState('');
  const [mood, setMood] = useState(mode === 'stop' ? 1 : mode === 'wait' ? 2 : 4);
  const [saved, setSaved] = useState(false);
  const stop = mode === 'stop';
  const upToday = todayPnl > 0;
  // A STOP on a green day (trade cap, give-back rule) is about keeping the profit, so it gets the green-day reminders.
  const greenish = mode === 'target' || mode === 'green' || (stop && upToday);
  const needsPhrase = mode === 'stop' || mode === 'target';
  const kicker = { stop: 'Your own rules say', wait: 'You just took a loss', target: selfStopped ? 'You locked in a green day' : 'You hit your daily target', green: 'You are green on the day' }[mode];
  const huge = { stop: <>STOP<br/>TRADING</>, wait: <>WALK<br/>AWAY</>, target: <>{selfStopped ? 'LOCKED IN' : 'TARGET HIT'}<br/>STOP NOW</>, green: <>LOCK<br/>IT IN</> }[mode];
  const line = {
    stop: todayCount === 0
      ? 'This morning, with a clear head, you decided not to trade today. Keep that promise to yourself. Close the platform and come back tomorrow.'
      : upToday
      ? 'You are up today, and your rules still say stop. The next trade cannot make this a better day, only a worse one. Walk away green.'
      : 'The next trade will not win it back. Going back in, again and again, is how a bad day turns into one of the days below.',
    wait: `This is the moment tilt starts. Stand up and leave the screen. When the timer ends, your max size is ${maxSize}.`,
    target: 'The money is only yours if you keep it. Nothing in your plan asks for another trade today. Close the platform while this is still a winning day.',
    green: `Stopping now makes today a winning day. Every trade from here puts today's profit at risk${target ? `, and your target is ${money(target)}` : ''}. If you do keep going, it is your A+ setup only, max ${maxSize}.`,
  }[mode];
  return <div className={`tilt-screen tilt-${mode}`} role="alertdialog" aria-modal="true" aria-labelledby="tilt-title">
    <div className="tilt-inner">
      <p className="tilt-kicker">{kicker}</p>
      <h1 id="tilt-title" className="tilt-huge">{huge}</h1>
      {stop && <p className="tilt-reasons">{reasons.join(' · ')}</p>}
      {mode === 'wait' && <p className="tilt-countdown"><strong>{minutesLeft}</strong> min cooldown left</p>}
      <p className="tilt-today">Today: <strong className={todayPnl >= 0 ? 'positive-text' : 'negative-text'}>{todayPnl > 0 ? '+' : ''}{money(todayPnl)}</strong> over {todayCount} {todayCount === 1 ? 'trade' : 'trades'}</p>
      <p className="tilt-line">{line}</p>

      {greenish && giveBacks.length > 0 && <section className="tilt-memory">
        <h2>Days you were up and gave it back</h2>
        {giveBacks.map(d => <div key={d.day} className="tilt-day">
          <div className="tilt-day-pnl giveback"><span className="positive-text">+{money(d.peak)}</span><span className="tilt-arrow">↓</span><span className={d.close >= 0 ? 'positive-text' : 'negative-text'}>{money(d.close)}</span></div>
          <div className="tilt-day-body">
            <strong>{longDate(d.day)} · up {money(d.peak)} at best, finished {money(d.close)} after {d.trades} trades</strong>
            {d.notes.length ? d.notes.slice(0, 2).map((n, i) => <blockquote key={i}>“{n}”</blockquote>) : <p className="muted">You did not write about this day. Open it on the calendar and write what it felt like.</p>}
          </div>
        </div>)}
      </section>}
      {greenish && whileGreen && whileGreen.trades > 0 && <p className="tilt-cost">In the past, you took <strong>{whileGreen.trades} trades</strong> while you were already green on the day ({whileGreen.days} days). Together they made <strong className={whileGreen.pnl >= 0 ? 'positive-text' : 'negative-text'}>{whileGreen.pnl >= 0 ? '+' : ''}{money(whileGreen.pnl)}</strong>.{whileGreen.pnl < 0 ? ' Trading on after going green has cost you money.' : ''}</p>}

      {remembered.length > 0 && (!greenish || giveBacks.length === 0) && <section className="tilt-memory">
        <h2>Remember how these days felt</h2>
        {remembered.map(d => <div key={d.day} className="tilt-day">
          <div className="tilt-day-pnl">{money(d.pnl)}</div>
          <div className="tilt-day-body">
            <strong>{longDate(d.day)} · {d.trades} {d.trades === 1 ? 'trade' : 'trades'}</strong>
            {d.notes.length ? d.notes.slice(0, 2).map((n, i) => <blockquote key={i}>“{n}”</blockquote>) : <p className="muted">You did not write about this day. Open it on the calendar and write what it felt like.</p>}
          </div>
        </div>)}
      </section>}

      {stop && broken.days > 0 && <p className="tilt-cost">By your current rules, you have broken your limits on <strong>{broken.days} {broken.days === 1 ? 'day' : 'days'}</strong>. Those days add up to <strong className={broken.pnl >= 0 ? 'positive-text' : 'negative-text'}>{money(broken.pnl)}</strong>.</p>}

      <section className="tilt-write">
        <h2>{greenish ? 'Write how it feels to stop while you are up' : 'Write how this feels right now'}</h2>
        <p className="muted">{greenish ? 'It goes into your notebook, so you can see how good days that you stopped on time compare with the ones you kept going.' : 'It goes into your notebook. You will read these words here the next time you are about to go back in.'}</p>
        <div className="nb-moods compact">{MOODS.map(m => <button type="button" key={m.value} className={`nb-mood ${mood === m.value ? 'selected' : ''}`} aria-pressed={mood === m.value} onClick={() => setMood(m.value)}><span>{m.face}</span>{m.label}</button>)}</div>
        <textarea rows={4} value={note} onChange={e => { setNote(e.target.value); setSaved(false); }} placeholder="How does your stomach feel? What did you tell yourself before each trade? What will this cost you outside trading?" />
        <button type="button" className="button secondary" disabled={saving || !note.trim()} onClick={async () => { if (await onSaveNote(note, mood)) { setNote(''); setSaved(true); } }}>{saving ? 'Saving…' : 'Save to my notebook'}</button>{saved && <span className="tilt-saved">Saved.</span>}
      </section>

      <section className="tilt-close">
        {needsPhrase ? <>
          <label>To close this screen, type <strong>{STOP_PHRASE}</strong><input value={typed} onChange={e => setTyped(e.target.value)} autoComplete="off" spellCheck={false} placeholder={STOP_PHRASE} /></label>
          <button type="button" className="button primary" disabled={!phraseMatches(typed)} onClick={onClose}>{stop ? 'I am closing the platform' : 'I am keeping my green day'}</button>
          <p className="tiny muted">This screen comes back in {STOP_RESHOW_MINUTES} minutes and every time you open the app today. A trade you log for today after this is marked as taken after you were done. It cannot close your broker platform. Only you can.</p>
        </> : mode === 'green' ? <>
          <button type="button" className="button primary" onClick={onLockIn}>Lock in my green day. I am done.</button>
          <button type="button" className="button secondary tilt-secondary" onClick={onClose}>Keep trading, A+ setups only</button>
          <p className="tiny muted">Locking in counts as done for today: the app switches to DONE, and any trade you log after that is marked. This pop-up comes back after every winning trade while you are green.</p>
        </> : <>
          <button type="button" className="button primary" onClick={onClose}>I am stepping away</button>
          <p className="tiny muted">Any trade you log for today during the cooldown is marked as taken in cooldown.</p>
        </>}
      </section>
    </div>
  </div>;
}

function EntryCard({ entry, dayPnl, onEdit, onDelete }: { entry: NotebookRow; dayPnl?: number | null; onEdit: () => void; onDelete: () => void }) {
  const m = moodInfo(entry.mood);
  return <div className={`nb-entry mood-${m.value}`}>
    <div className="nb-entry-face" title={m.label}>{m.face}</div>
    <div className="nb-entry-body">
      <div className="nb-entry-meta"><strong>{longDate(entry.entry_date)}{entry.entry_time ? ` · ${entry.entry_time.slice(0, 5)}` : ''}</strong>{dayPnl != null && <span className={dayPnl >= 0 ? 'positive-text' : 'negative-text'}>Day {money(dayPnl)}</span>}</div>
      {entry.body && <p>{entry.body}</p>}
      {(entry.tags ?? []).length > 0 && <div className="nb-entry-tags">{(entry.tags ?? []).map(t => <span key={t}>{t}</span>)}</div>}
    </div>
    <div className="nb-entry-actions"><button type="button" className="text-button" onClick={onEdit}>Edit</button><button type="button" className="text-button" onClick={onDelete}>Delete</button></div>
  </div>;
}

function NotebookTable({ title, rows, showVs }: { title: string; rows: (MoodRow | TagRow)[]; showVs?: boolean }) {
  return <div className="report-block"><h3 className="report-subtitle">{title}</h3>{rows.length === 0 ? <p className="muted tiny">Nothing to show yet.</p> : <div className="table-wrap"><table className="report-table"><thead><tr><th>Group</th><th>Days</th><th>Avg day</th>{showVs && <th>vs other days</th>}<th>Trades / day</th><th>Rule breaks</th></tr></thead><tbody>{rows.map(r => <tr key={r.label}><td>{r.label}{r.days < MIN_DAYS && <span className="low-sample">low sample</span>}</td><td>{r.days}</td><td className={r.avgDayPnl >= 0 ? 'positive-text' : 'negative-text'}>{money(r.avgDayPnl)}</td>{showVs && <td className={(r as TagRow).vsOthers >= 0 ? 'positive-text' : 'negative-text'}>{(r as TagRow).vsOthers >= 0 ? '+' : ''}{money((r as TagRow).vsOthers)}</td>}<td>{r.avgTrades.toFixed(1)}</td><td>{Math.round(r.ruleBreakRate)}%</td></tr>)}</tbody></table></div>}</div>;
}
