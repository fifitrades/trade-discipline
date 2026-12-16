'use client';

// Screens for the Session journal (pre-session check-in + post-session review) and the Weekly review.
// They hold the form state; saving goes through the callbacks the page passes in.

import { FormEvent, ReactNode, useEffect, useState } from 'react';
import { moodInfo } from './notebook';
import {
  addDays, BODY_FLAGS, Decision, decisionLabel, DECISIONS, emptyJournal, emptyWeekly, EMOTIONAL_STATES, isOverride,
  PRE_QUESTIONS, recommendDecision, ReportRow, RISK_CHECKS, RISK_NO_TRADE, RISK_OBSERVE, riskBand, RiskResult, riskScore, SessionJournal, WeekStats, WeeklyReview,
} from './journal';

const money = (n: number) => new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(n);
const longDate = (s: string) => new Date(`${s}T12:00:00`).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const shortDate = (s: string) => new Date(`${s}T12:00:00`).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
const MIN_DAYS = 3;

function Step({ n, title, sub, children }: { n: string; title: string; sub?: string; children: ReactNode }) {
  return <section className="jr-step"><div className="jr-step-head"><span className="jr-num">{n}</span><div><h3>{title}</h3>{sub && <p className="muted tiny">{sub}</p>}</div></div>{children}</section>;
}

// `invert`: for checklist items where "Yes" is the risky answer (shown red) and "No" the healthy one (green).
function YesNo({ value, onChange, labels = ['Yes', 'No'], invert = false }: { value: boolean | null; onChange: (v: boolean) => void; labels?: [string, string]; invert?: boolean }) {
  return <div className="jr-yesno" role="radiogroup">
    <button type="button" role="radio" aria-checked={value === true} className={value === true ? `selected ${invert ? 'no' : 'yes'}` : ''} onClick={() => onChange(true)}>{labels[0]}</button>
    <button type="button" role="radio" aria-checked={value === false} className={value === false ? `selected ${invert ? 'yes' : 'no'}` : ''} onClick={() => onChange(false)}>{labels[1]}</button>
  </div>;
}

function Scale({ label, value, onChange }: { label: string; value: number | null; onChange: (v: number) => void }) {
  return <div className="jr-scale"><span>{label}</span><div role="radiogroup" aria-label={label}>{Array.from({ length: 11 }, (_, i) => <button type="button" key={i} role="radio" aria-checked={value === i} className={`${value === i ? 'selected' : ''} ${i <= 3 ? 'lo' : i <= 5 ? 'mid' : 'hi'}`} onClick={() => onChange(i)}>{i}</button>)}</div></div>;
}

const bandLabel = { ready: 'Ready', observe: 'Caution: observe only', no_trade: 'Not fit to trade' } as const;

/** Small coloured score, e.g. in tables and the archive. */
export function ScorePill({ score }: { score: number | null | undefined }) {
  if (score == null) return null;
  return <span className={`jr-score-pill jr-${riskBand(score)}`} title="Tilt Risk Score">{score}/100</span>;
}

/** The big live score with a 0-100 bar and what is adding points. */
function ScoreCard({ risk, bodyRule }: { risk: RiskResult; bodyRule: boolean }) {
  const band = bodyRule ? 'no_trade' : risk.band;
  const adding = risk.items.filter(i => i.points > 0).sort((a, b) => b.points - a.points);
  return <div className={`jr-scorecard jr-${band}`} aria-live="polite">
    <div className="jr-score-main">
      <span className="jr-score-label">Tilt Risk Score</span>
      <strong className="jr-score-num">{risk.score}<small>/100</small></strong>
      <span className="jr-score-band">{risk.complete ? (bodyRule ? 'Not fit to trade (body warning)' : bandLabel[band]) : 'Answer every item to finish your score'}</span>
    </div>
    <div className="jr-score-bar" role="img" aria-label={`Score ${risk.score} out of 100. ${RISK_OBSERVE} and up: observe only. ${RISK_NO_TRADE} and up: no trade.`}>
      <div className="jr-score-fill" style={{ width: `${risk.score}%` }} />
      <span className="jr-score-mark" style={{ left: `${RISK_OBSERVE}%` }}><em>{RISK_OBSERVE}</em></span>
      <span className="jr-score-mark" style={{ left: `${RISK_NO_TRADE}%` }}><em>{RISK_NO_TRADE}</em></span>
    </div>
    <div className="jr-score-scale"><span>0–{RISK_OBSERVE - 1} ready</span><span>{RISK_OBSERVE}–{RISK_NO_TRADE - 1} observe only</span><span>{RISK_NO_TRADE}+ no trade</span></div>
    {adding.length > 0 ? <ul className="jr-score-items">{adding.map(i => <li key={i.label}><b>+{i.points}</b> {i.label}</li>)}</ul> : <p className="muted tiny">Nothing is adding risk so far.</p>}
  </div>;
}

export function DecisionPill({ d }: { d: Decision | null | undefined }) {
  return <span className={`jr-pill jr-${d ?? 'none'}`}>{decisionLabel(d)}</span>;
}

export function ReportTable({ title, rows, note }: { title: string; rows: ReportRow[]; note?: string }) {
  return <div className="report-block"><h3 className="report-subtitle">{title}</h3>{note && <p className="muted tiny">{note}</p>}
    {rows.length === 0 ? <p className="muted tiny">Fill in the journal on days you trade and this fills in.</p> :
      <div className="table-wrap"><table className="report-table"><thead><tr><th>Days where…</th><th>Days</th><th>Avg day</th><th>Green days</th><th>Trades / day</th><th>Rule breaks</th></tr></thead>
        <tbody>{rows.map(r => <tr key={r.label}><td>{r.label}{r.days < MIN_DAYS && <span className="low-sample">low sample</span>}</td><td>{r.days}</td><td className={r.avgDayPnl >= 0 ? 'positive-text' : 'negative-text'}>{money(r.avgDayPnl)}</td><td>{r.greenDays} / {r.days}</td><td>{r.avgTrades.toFixed(1)}</td><td>{Math.round(r.ruleBreakRate)}%</td></tr>)}</tbody></table></div>}
  </div>;
}

export type JournalTab = 'pre' | 'during' | 'post';
type DayFacts = { pnl: number; trades: number; ruleBreaks: number; lockedTrades: number };

export function SessionJournalView(props: {
  date: string; today: string; onDateChange: (d: string) => void; saved: SessionJournal | null;
  yesterdayLesson: { day: string; text: string } | null; weekCommitment: string | null;
  facts: DayFacts; baseMaxLoss: number; baseMaxTrades: number; saving: boolean;
  onSave: (j: SessionJournal, part: 'pre' | 'post') => Promise<boolean>;
  history: SessionJournal[]; pnlFor: (day: string) => number | null;
  tab: JournalTab; onTabChange: (t: JournalTab) => void; duringContent: ReactNode; duringCount: number;
  lastSession: { day: string; pnl: number } | null; // your last trading day before this one, for the score
}) {
  const { date, today, saved, facts, saving } = props;
  const [j, setJ] = useState<SessionJournal>(saved ?? emptyJournal(date));
  const { tab, onTabChange: setTab } = props;
  const [ack, setAck] = useState(false);
  const [msg, setMsg] = useState('');
  // Reload the form when the day changes or a save comes back.
  useEffect(() => { setJ(saved ?? emptyJournal(date)); setAck(!!saved?.overrode_advice); setMsg(''); }, [date, saved]);

  const set = <K extends keyof SessionJournal>(k: K, v: SessionJournal[K]) => setJ(x => ({ ...x, [k]: v }));
  const lastRed = !!props.lastSession && props.lastSession.pnl < 0;
  const risk = riskScore(j, lastRed);
  const advice = recommendDecision(j, lastRed);
  const override = isOverride(j.decision, advice?.decision);

  async function savePre(e: FormEvent) {
    e.preventDefault(); setMsg('');
    if (!risk.complete) { setMsg('Answer every item in steps 01 and 02 (clarity, energy, the questions and the checklist) to get your Tilt Risk Score.'); return; }
    if (!j.decision) { setMsg('Choose your decision for today (step 03).'); return; }
    if (override && !ack) { setMsg('Your answers point to a more careful decision. Tick the box under your decision to confirm, or choose again.'); return; }
    let maxLoss = j.plan_max_loss, maxTrades = j.plan_max_trades;
    // Today's plan can only make your normal limits stricter.
    if (maxLoss != null && maxLoss > props.baseMaxLoss) maxLoss = props.baseMaxLoss;
    if (maxTrades != null && maxTrades > props.baseMaxTrades) maxTrades = props.baseMaxTrades;
    const ok = await props.onSave({ ...j, plan_max_loss: maxLoss, plan_max_trades: maxTrades, overrode_advice: override, risk_score: risk.score, last_session_red: lastRed }, 'pre');
    if (ok) setMsg(j.decision === 'ready' ? 'Saved. Your plan limits apply to today.' : `Saved. Today is ${decisionLabel(j.decision)}: the app is locked for trading today.`);
  }
  async function savePost(e: FormEvent) {
    e.preventDefault(); setMsg('');
    if (j.post_followed_plan === null) { setMsg('Answer "Did I follow my plan?" first.'); return; }
    const ok = await props.onSave({ ...j, post_result: facts.pnl, post_completed_at: new Date().toISOString() }, 'post');
    if (ok) setMsg('Post-session review saved. Your lesson will be shown at the top of your next pre-session check.');
  }

  const isToday = date === today;
  return <div className="jr">
    <div className="jr-top">
      <div className="jr-date"><button type="button" className="button secondary" onClick={() => props.onDateChange(addDays(date, -1))} aria-label="Previous day">‹</button><input type="date" value={date} max={today} onChange={e => e.target.value && props.onDateChange(e.target.value)} /><button type="button" className="button secondary" disabled={date >= today} onClick={() => props.onDateChange(addDays(date, 1))} aria-label="Next day">›</button>{!isToday && <button type="button" className="text-button" onClick={() => props.onDateChange(today)}>Today</button>}</div>
      <div className="jr-tabs" role="tablist"><button type="button" role="tab" aria-selected={tab === 'pre'} className={tab === 'pre' ? 'selected' : ''} onClick={() => setTab('pre')}>Before the session {saved?.decision && '✓'}</button><button type="button" role="tab" aria-selected={tab === 'during'} className={tab === 'during' ? 'selected' : ''} onClick={() => setTab('during')}>During{props.duringCount > 0 && ` (${props.duringCount})`}</button><button type="button" role="tab" aria-selected={tab === 'post'} className={tab === 'post' ? 'selected' : ''} onClick={() => setTab('post')}>After the session {saved?.post_completed_at && '✓'}</button></div>
    </div>
    <p className="jr-reminder">I do not need to make money today. I need to make sound decisions today.</p>
    {props.yesterdayLesson && tab === 'pre' && <div className="jr-lesson"><span>Your lesson from {longDate(props.yesterdayLesson.day)}</span><p>“{props.yesterdayLesson.text}”</p></div>}
    {props.weekCommitment && tab === 'pre' && <div className="jr-lesson commit"><span>This week you are practising</span><p>{props.weekCommitment}</p></div>}

    {tab === 'during' ? <div className="jr-form"><Step n="↻" title="During the session" sub="Notes as you go: after a loss, when you feel the urge, when you stop. Pick a mood and tags so the archive can show what goes with your good and bad days.">{props.duringContent}</Step></div> : tab === 'pre' ? <form className="jr-form" onSubmit={savePre}>
      <Step n="01" title="Arrive as you are" sub="Be honest. No judgement.">
        <label className="jr-field">Market / session<input value={j.market} onChange={e => set('market', e.target.value)} placeholder="e.g. XAUUSD, New York open" /></label>
        <label className="jr-field">What am I feeling?<textarea rows={2} value={j.feelings} onChange={e => set('feelings', e.target.value)} /></label>
        <div className="jr-field"><span>What is happening in my body?</span><div className="nb-tags">{BODY_FLAGS.map(f => <button type="button" key={f} aria-pressed={j.body_flags.includes(f)} className={`nb-tag ${j.body_flags.includes(f) ? 'selected warn' : ''}`} onClick={() => set('body_flags', j.body_flags.includes(f) ? j.body_flags.filter(x => x !== f) : [...j.body_flags, f])}>{f}</button>)}</div></div>
        <Scale label="Mind clarity" value={j.clarity} onChange={v => set('clarity', v)} />
        <Scale label="Energy" value={j.energy} onChange={v => set('energy', v)} />
        <div className="jr-field"><span>Emotional state</span><div className="nb-tags">{EMOTIONAL_STATES.map(s => <button type="button" key={s} aria-pressed={j.emotional_state === s} className={`nb-tag ${j.emotional_state === s ? 'selected' : ''}`} onClick={() => set('emotional_state', j.emotional_state === s ? '' : s)}>{s}</button>)}</div></div>
        <label className="jr-field">What&apos;s on my mind?<textarea rows={2} value={j.on_mind} onChange={e => set('on_mind', e.target.value)} /></label>
      </Step>

      <Step n="02" title="Questions before I trade">
        {PRE_QUESTIONS.map(q => <div key={q.key} className="jr-q"><div><strong>{q.text}</strong><span className="muted tiny">{q.hint}</span></div><YesNo value={j[q.key]} onChange={v => set(q.key, v)} /></div>)}
        <p className="jr-subhead">Is any of this true today?</p>
        {RISK_CHECKS.map(c => <div key={c.key} className="jr-q"><div><strong>{c.text}</strong></div><YesNo invert value={j[c.key]} onChange={v => set(c.key, v)} /></div>)}
        <div className="jr-q jr-auto"><div><strong>My last session</strong><span className="muted tiny">Filled in from your trades</span></div><span className={props.lastSession ? (lastRed ? 'negative-text' : 'positive-text') : 'muted'}>{props.lastSession ? `${shortDate(props.lastSession.day)}: ${money(props.lastSession.pnl)}${lastRed ? ' (+8)' : ''}` : 'No earlier trading day'}</span></div>
        <div className="jr-scenario"><strong>Today&apos;s scenario check</strong><p>If I woke with a bad headache, slept poorly, or carried yesterday&apos;s loss into today, would I still choose to trade?</p><label className="jr-field">What does my honest answer tell me?<textarea rows={2} value={j.scenario_answer} onChange={e => set('scenario_answer', e.target.value)} /></label></div>
      </Step>

      <ScoreCard risk={risk} bodyRule={j.body_flags.length > 0} />
      <Step n="03" title="My decision for today" sub="Choose one. A readiness check is not a signal to trade.">
        {advice && <div className={`jr-advice jr-${advice.decision}`}><strong>Score {advice.score}/100 points to: {decisionLabel(advice.decision)}</strong><p>{advice.reasons[0]}</p></div>}
        <div className="jr-decisions">{DECISIONS.map(d => <button type="button" key={d.value} aria-pressed={j.decision === d.value} className={`jr-decision jr-${d.value} ${j.decision === d.value ? 'selected' : ''}`} onClick={() => { set('decision', d.value); setAck(false); }}><strong>{d.label}</strong><span>{d.hint}</span></button>)}</div>
        {override && <label className="jr-ack"><input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)} /> My answers point to {decisionLabel(advice?.decision)}. I understand, and I still choose {decisionLabel(j.decision)}. <em>(This is recorded, so you can see later how these days go.)</em></label>}
        {j.decision && j.decision !== 'ready' && <p className="notice">Choosing {decisionLabel(j.decision)} locks today in the app: the banner shows STOP and any trade you log is marked. A disciplined no-trade decision is progress.</p>}
        <label className="jr-field">Why is this the right decision?<textarea rows={2} value={j.decision_why} onChange={e => set('decision_why', e.target.value)} /></label>
      </Step>

      {j.decision === 'ready' && <Step n="04" title="Today's plan" sub="Write it before placing any order.">
        <label className="jr-field">Setup / confirmation<textarea rows={2} value={j.plan_setup} onChange={e => set('plan_setup', e.target.value)} placeholder="The only setup I will take today, and what confirms it" /></label>
        <div className="jr-grid4"><label className="jr-field">Entry<input value={j.plan_entry} onChange={e => set('plan_entry', e.target.value)} /></label><label className="jr-field">Stop<input value={j.plan_stop} onChange={e => set('plan_stop', e.target.value)} /></label><label className="jr-field">Target<input value={j.plan_target} onChange={e => set('plan_target', e.target.value)} /></label><label className="jr-field">Risk<input value={j.plan_risk} onChange={e => set('plan_risk', e.target.value)} placeholder="$ per trade" /></label></div>
        <div className="jr-grid3"><label className="jr-field">Max daily loss ($)<input type="number" min={1} step="0.01" max={props.baseMaxLoss} value={j.plan_max_loss ?? ''} onChange={e => set('plan_max_loss', e.target.value === '' ? null : Number(e.target.value))} placeholder={`${props.baseMaxLoss}`} /></label><label className="jr-field">Max trades<input type="number" min={1} max={props.baseMaxTrades} step={1} value={j.plan_max_trades ?? ''} onChange={e => set('plan_max_trades', e.target.value === '' ? null : Number(e.target.value))} placeholder={`${props.baseMaxTrades}`} /></label><div className="jr-field"><span>Leverage / size appropriate?</span><YesNo value={j.size_ok} onChange={v => set('size_ok', v)} /></div></div>
        <p className="muted tiny">These become today&apos;s limits in the app. They can only be stricter than your Risk guardrails ({money(props.baseMaxLoss)}, {props.baseMaxTrades} trades), never looser.</p>
      </Step>}
      {msg && <p className="notice">{msg}</p>}
      <button className="button primary" disabled={saving}>{saving ? 'Saving…' : saved?.decision ? 'Update pre-session check' : 'Save pre-session check'}</button>
    </form> : <form className="jr-form" onSubmit={savePost}>
      <Step n="05" title="After the session" sub="Judge your process, not just your P&L.">
        {!saved?.decision && <p className="notice warning">No pre-session check was saved for this day.</p>}
        {saved?.decision && <div className="jr-recap"><span>This morning you chose</span><DecisionPill d={saved.decision} />{saved.decision === 'ready' && saved.plan_setup && <em>“{saved.plan_setup}”</em>}</div>}
        <div className="account-summary-grid report-stats">
          <div className="account-stat"><span>Result / P&amp;L</span><strong className={facts.pnl >= 0 ? 'positive-text' : 'negative-text'}>{money(facts.pnl)}</strong><small>From the trades you logged</small></div>
          <div className="account-stat"><span>Trades</span><strong>{facts.trades}</strong><small>{saved?.decision === 'ready' && saved.plan_max_trades ? `Plan allowed ${saved.plan_max_trades}` : saved?.decision && saved.decision !== 'ready' ? 'Plan allowed 0' : ' '}</small></div>
          <div className="account-stat"><span>Rule breaks</span><strong className={facts.ruleBreaks ? 'negative-text' : ''}>{facts.ruleBreaks}</strong><small>{facts.lockedTrades} taken after STOP / in cooldown</small></div>
        </div>
        <div className="jr-q"><div><strong>Did I follow my plan?</strong><span className="muted tiny">Did I respect my decision and my rules?</span></div><YesNo value={j.post_followed_plan} onChange={v => set('post_followed_plan', v)} /></div>
        <label className="jr-field">What did I do well?<textarea rows={2} value={j.post_did_well} onChange={e => set('post_did_well', e.target.value)} /></label>
        <label className="jr-field">What will I learn or change?<textarea rows={2} value={j.post_change} onChange={e => set('post_change', e.target.value)} /></label>
        <label className="jr-field">One lesson for next time<input value={j.post_lesson} onChange={e => set('post_lesson', e.target.value)} placeholder="Shown to you before your next session" /></label>
      </Step>
      {msg && <p className="notice">{msg}</p>}
      <button className="button primary" disabled={saving}>{saving ? 'Saving…' : saved?.post_completed_at ? 'Update post-session review' : 'Save post-session review'}</button>
    </form>}
    <p className="jr-footer">No setup is a setup. Protect your capital. Walk away when you are not clear.</p>

    <h3 className="report-subtitle">Recent days</h3>
    {props.history.length === 0 ? <p className="muted tiny">No journal days yet.</p> : <div className="table-wrap"><table className="report-table jr-history"><thead><tr><th>Day</th><th>Score</th><th>Decision</th><th>Clarity</th><th>Energy</th><th>P&amp;L</th><th>Followed plan</th><th>Lesson</th></tr></thead><tbody>{props.history.slice(0, 30).map(h => { const p = props.pnlFor(h.journal_date); return <tr key={h.journal_date} className={h.journal_date === date ? 'selected-row' : ''} onClick={() => props.onDateChange(h.journal_date)}><td>{shortDate(h.journal_date)}</td><td><ScorePill score={h.risk_score} />{h.risk_score == null && '—'}</td><td><DecisionPill d={h.decision} />{h.overrode_advice && <span className="low-sample">overrode advice</span>}</td><td>{h.clarity ?? '—'}</td><td>{h.energy ?? '—'}</td><td className={p == null ? '' : p >= 0 ? 'positive-text' : 'negative-text'}>{p == null ? 'No trades' : money(p)}</td><td>{h.post_followed_plan == null ? '—' : h.post_followed_plan ? 'Yes' : 'No'}</td><td className="jr-lesson-cell">{h.post_lesson || '—'}</td></tr>; })}</tbody></table></div>}
  </div>;
}

export function WeeklyReviewView(props: {
  weekStart: string; thisWeek: string; onWeekChange: (d: string) => void; saved: WeeklyReview | null; stats: WeekStats;
  lastCommitment: string | null; saving: boolean; onSave: (w: WeeklyReview) => Promise<boolean>; history: WeeklyReview[];
}) {
  const { weekStart: ws, stats: s, saved } = props;
  const [w, setW] = useState<WeeklyReview>(saved ?? emptyWeekly(ws));
  const [msg, setMsg] = useState('');
  useEffect(() => { setW(saved ?? emptyWeekly(ws)); setMsg(''); }, [ws, saved]);
  const set = (k: keyof WeeklyReview, v: string) => setW(x => ({ ...x, [k]: v }));
  const field = (k: keyof WeeklyReview, label: string, placeholder = '') => <label className="jr-field">{label}<textarea rows={2} value={String(w[k] ?? '')} onChange={e => set(k, e.target.value)} placeholder={placeholder} /></label>;
  async function save(e: FormEvent) { e.preventDefault(); if (await props.onSave(w)) setMsg('Weekly review saved. Your commitment will show on the Dashboard and in your pre-session checks next week.'); }
  return <div className="jr">
    <div className="jr-top"><div className="jr-date"><button type="button" className="button secondary" onClick={() => props.onWeekChange(addDays(ws, -7))} aria-label="Previous week">‹</button><strong className="jr-week">{longDate(ws)} – {shortDate(addDays(ws, 6))}</strong><button type="button" className="button secondary" disabled={ws >= props.thisWeek} onClick={() => props.onWeekChange(addDays(ws, 7))} aria-label="Next week">›</button>{ws !== props.thisWeek && <button type="button" className="text-button" onClick={() => props.onWeekChange(props.thisWeek)}>This week</button>}</div></div>
    {props.lastCommitment && <div className="jr-lesson commit"><span>Last week you committed to practise</span><p>{props.lastCommitment}</p></div>}
    <div className="account-summary-grid report-stats jr-weekstats">
      <div className="account-stat"><span>Week P&amp;L</span><strong className={s.pnl >= 0 ? 'positive-text' : 'negative-text'}>{money(s.pnl)}</strong><small>{s.trades} trades · {s.greenDays} green / {s.redDays} red days</small></div>
      <div className="account-stat"><span>Pre-session checks</span><strong>{s.checkIns}</strong><small>{s.readyDays} ready · {s.observeDays} observe · {s.noTradeDays} no trade</small></div>
      <div className="account-stat"><span>Post-session reviews</span><strong>{s.postDone}</strong><small>of {s.tradingDays} trading days</small></div>
      <div className="account-stat"><span>Rule breaks</span><strong className={s.ruleBreaks ? 'negative-text' : ''}>{s.ruleBreaks}</strong><small>{s.overrides} days you overrode the advice</small></div>
    </div>
    <form className="jr-form" onSubmit={save}>
      <Step n="01" title="What patterns did I notice?">
        {field('common_state', 'My most common emotional state', s.commonState ? `Your check-ins say: ${s.commonState}` : '')}
        {field('physical_signs', 'Physical signs I ignored or respected', s.bodyFlags ? `You ticked a body warning on ${s.bodyFlags} ${s.bodyFlags === 1 ? 'day' : 'days'}` : '')}
        {field('overtrade_tempt', 'When was I most tempted to overtrade?')}
        {field('stayed_patient', 'What helped me stay patient?')}
      </Step>
      <Step n="02" title="My process, not just my P&L">
        {field('proud_decision', 'A decision I am proud of')}
        {field('struggled_rule', 'A rule I struggled to follow')}
      </Step>
      <Step n="03" title="One commitment for next week">
        {field('practise_behaviour', 'The behaviour I will practise', 'e.g. After my first loss I close the platform for 30 minutes')}
        {field('reminder', 'What will remind me to do it?')}
      </Step>
      {msg && <p className="notice">{msg}</p>}
      <button className="button primary" disabled={props.saving}>{props.saving ? 'Saving…' : saved ? 'Update weekly review' : 'Save weekly review'}</button>
    </form>
    <p className="jr-footer">A disciplined no-trade decision is progress. My goal is consistency of process.</p>
    <h3 className="report-subtitle">Past weekly reviews</h3>
    {props.history.length === 0 ? <p className="muted tiny">No weekly reviews yet.</p> : <div className="jr-weeks">{props.history.map(h => <button type="button" key={h.week_start} className="tilt-row" onClick={() => props.onWeekChange(h.week_start)}><span className="tilt-row-body"><strong>Week of {longDate(h.week_start)}</strong>{h.practise_behaviour ? <em>Practise: {h.practise_behaviour}</em> : <span className="muted">No commitment written</span>}</span></button>)}</div>}
  </div>;
}

// ---- Journal archive: every day you traded or wrote, newest first, to look back and reflect. ----
export type ArchiveNote = { id: string; time: string | null; mood: number; tags: string[]; body: string };
export type ArchiveDay = { day: string; pnl: number | null; trades: number; journal: SessionJournal | null; notes: ArchiveNote[] };

const monthKey = (d: string) => d.slice(0, 7);
const monthName = (k: string) => new Date(`${k}-15T12:00:00`).toLocaleDateString('en-CA', { month: 'long', year: 'numeric' });

export function JournalArchive({ days, weekly, seasonStart, onOpen }: { days: ArchiveDay[]; weekly: WeeklyReview[]; seasonStart: string | null; onOpen: (day: string) => void }) {
  const months = [...new Set(days.map(d => monthKey(d.day)))];
  const [month, setMonth] = useState<string>('all');
  const [q, setQ] = useState('');
  const [writtenOnly, setWrittenOnly] = useState(false);
  const needle = q.trim().toLowerCase();
  const text = (d: ArchiveDay) => [d.journal?.feelings, d.journal?.on_mind, d.journal?.decision_why, d.journal?.scenario_answer, d.journal?.plan_setup, d.journal?.post_did_well, d.journal?.post_change, d.journal?.post_lesson, d.journal?.emotional_state, ...d.notes.map(n => `${n.body} ${n.tags.join(' ')}`)].filter(Boolean).join(' ').toLowerCase();
  const hasWriting = (d: ArchiveDay) => !!d.journal || d.notes.length > 0;
  const shown = days.filter(d => (month === 'all' || monthKey(d.day) === month) && (!writtenOnly || hasWriting(d)) && (!needle || text(d).includes(needle)));
  const groups = [...new Set(shown.map(d => monthKey(d.day)))];
  const weeklyFor = (k: string) => weekly.filter(w => monthKey(w.week_start) === k);
  return <div className="jr-archive">
    <div className="jr-archive-filters">
      <select value={month} onChange={e => setMonth(e.target.value)} aria-label="Month"><option value="all">All months</option>{months.map(m => <option key={m} value={m}>{monthName(m)}</option>)}</select>
      <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search your notes (e.g. revenge, headache, FOMO)" aria-label="Search notes" />
      <label className="jr-check"><input type="checkbox" checked={writtenOnly} onChange={e => setWrittenOnly(e.target.checked)} /> Only days I wrote about</label>
    </div>
    {shown.length === 0 && <p className="muted">Nothing matches.</p>}
    {groups.map(k => { const inMonth = shown.filter(d => monthKey(d.day) === k); const pnl = inMonth.reduce((s, d) => s + (d.pnl ?? 0), 0); return <section key={k} className="jr-month">
      <h3 className="jr-month-head"><span>{monthName(k)}</span><small>{inMonth.filter(d => d.trades).length} trading days · <b className={pnl >= 0 ? 'positive-text' : 'negative-text'}>{money(pnl)}</b>{seasonStart && k < monthKey(seasonStart) && ' · before your fresh start'}</small></h3>
      {weeklyFor(k).filter(w => w.practise_behaviour).map(w => <div key={w.week_start} className="jr-lesson commit"><span>Week of {shortDate(w.week_start)}: you committed to</span><p>{w.practise_behaviour}</p></div>)}
      {inMonth.map(d => { const j = d.journal; return <article key={d.day} className="jr-day">
        <header><strong>{longDate(d.day)}</strong>{d.pnl != null && <span className={d.pnl >= 0 ? 'positive-text' : 'negative-text'}>{money(d.pnl)} · {d.trades} {d.trades === 1 ? 'trade' : 'trades'}</span>}<ScorePill score={j?.risk_score} />{j?.decision && <DecisionPill d={j.decision} />}{j?.clarity != null && <span className="muted tiny">Clarity {j.clarity} · Energy {j.energy ?? '—'}</span>}<button type="button" className="text-button" onClick={() => onOpen(d.day)}>Open day</button></header>
        {j && (j.feelings || j.on_mind || j.emotional_state || j.body_flags.length > 0) && <p className="jr-line"><span>Before</span>{[j.emotional_state, j.body_flags.join(', '), j.feelings, j.on_mind].filter(Boolean).join(' · ')}</p>}
        {j?.decision_why && <p className="jr-line"><span>Why</span>{j.decision_why}</p>}
        {j?.decision === 'ready' && j.plan_setup && <p className="jr-line"><span>Plan</span>{j.plan_setup}</p>}
        {d.notes.map(n => <p key={n.id} className="jr-line note"><span>{moodInfo(n.mood).face} {n.time?.slice(0, 5) ?? ''}</span>{n.body || <em className="muted">{n.tags.join(', ')}</em>}</p>)}
        {j?.post_completed_at && <p className="jr-line"><span>After</span>{j.post_followed_plan ? 'Followed my plan.' : 'Did not follow my plan.'} {[j.post_did_well && `Did well: ${j.post_did_well}`, j.post_change && `Change: ${j.post_change}`].filter(Boolean).join(' · ')}</p>}
        {j?.post_lesson && <p className="jr-line lesson"><span>Lesson</span>{j.post_lesson}</p>}
        {!hasWriting(d) && <p className="muted tiny">Nothing written for this day.</p>}
      </article>; })}
    </section>; })}
  </div>;
}
