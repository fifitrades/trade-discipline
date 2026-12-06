'use client';

// Dashboard charts: cumulative trading P&L (line) and daily P&L (bars). Plain SVG, no chart library.
// Both share the same x positions (one per trading day), so hovering one day highlights it in both.

import { KeyboardEvent, PointerEvent, useEffect, useMemo, useRef, useState } from 'react';

export type DayPoint = { day: string; pnl: number };
type Range = '30' | '90' | '365' | 'all';
const RANGES: { key: Range; label: string }[] = [
  { key: '30', label: '30 days' }, { key: '90', label: '90 days' }, { key: '365', label: '1 year' }, { key: 'all', label: 'All' },
];

const money = (n: number) => new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 0 }).format(n);
const moneyExact = (n: number) => new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 2 }).format(n);
const short = (s: string) => new Date(`${s}T12:00:00`).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
const long = (s: string) => new Date(`${s}T12:00:00`).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });

/** About 4-5 round tick values covering [min, max], always including 0. */
function niceTicks(min: number, max: number): number[] {
  const lo = Math.min(0, min), hi = Math.max(0, max);
  const span = hi - lo || 1;
  const raw = span / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) ?? raw;
  const ticks: number[] = [];
  for (let v = Math.floor(lo / step) * step; v <= hi + step * 0.001; v += step) ticks.push(Math.round(v * 100) / 100);
  if (ticks[ticks.length - 1] < hi) ticks.push(ticks[ticks.length - 1] + step);
  return ticks;
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(800);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.floor(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

const H = 210, M = { top: 14, right: 14, bottom: 26, left: 66 };

export function PerformanceCharts({ days, today }: { days: DayPoint[]; today: string }) {
  const [range, setRange] = useState<Range>('90');
  const [hover, setHover] = useState<number | null>(null);
  const [wrapRef, width] = useWidth<HTMLElement>();

  const all = useMemo(() => [...days].sort((a, b) => a.day.localeCompare(b.day)), [days]);
  // The running total starts from everything before the chosen range, so the line shows real cumulative P&L.
  const { shown, startTotal } = useMemo(() => {
    if (range === 'all') return { shown: all, startTotal: 0 };
    const from = new Date(`${today}T12:00:00`);
    from.setDate(from.getDate() - Number(range) + 1);
    const fromKey = `${from.getFullYear()}-${String(from.getMonth() + 1).padStart(2, '0')}-${String(from.getDate()).padStart(2, '0')}`;
    return { shown: all.filter(d => d.day >= fromKey), startTotal: all.filter(d => d.day < fromKey).reduce((s, d) => s + d.pnl, 0) };
  }, [all, range, today]);
  const points = useMemo(() => {
    let run = startTotal;
    return shown.map(d => { run += d.pnl; return { ...d, total: run }; });
  }, [shown, startTotal]);

  const plotW = width - M.left - M.right;
  const plotH = H - M.top - M.bottom;
  const n = points.length;
  const step = n ? plotW / n : plotW;
  const xAt = (i: number) => M.left + step * (i + 0.5);

  const lineTicks = niceTicks(Math.min(startTotal, ...points.map(p => p.total)), Math.max(startTotal, ...points.map(p => p.total)));
  const barTicks = niceTicks(Math.min(0, ...points.map(p => p.pnl)), Math.max(0, ...points.map(p => p.pnl)));
  const yScale = (ticks: number[]) => (v: number) => M.top + plotH - ((v - ticks[0]) / (ticks[ticks.length - 1] - ticks[0] || 1)) * plotH;
  const yLine = yScale(lineTicks), yBar = yScale(barTicks);

  const linePath = points.map((p, i) => `${i ? 'L' : 'M'}${xAt(i).toFixed(1)},${yLine(p.total).toFixed(1)}`).join('');
  const barW = Math.max(2, Math.min(18, step - 2)); // keeps at least a 2px gap between bars

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - box.left - M.left;
    setHover(n ? Math.max(0, Math.min(n - 1, Math.floor(x / step))) : null);
  };
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (!n) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); setHover(h => Math.min(n - 1, (h ?? -1) + 1)); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); setHover(h => Math.max(0, (h ?? n) - 1)); }
    if (e.key === 'Escape') setHover(null);
  };
  const hp = hover !== null ? points[hover] : null;
  const tipLeft = hover !== null ? Math.min(Math.max(xAt(hover), 90), width - 90) : 0;
  const labelIdx = n <= 1 ? [0] : n === 2 ? [0, 1] : [0, Math.floor((n - 1) / 2), n - 1];

  const axes = (ticks: number[], y: (v: number) => number) => <g aria-hidden="true">
    {ticks.map(t => <g key={t}><line x1={M.left} x2={width - M.right} y1={y(t)} y2={y(t)} className={t === 0 ? 'chart-zero' : 'chart-grid'} /><text x={M.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="chart-tick">{money(t)}</text></g>)}
    {n > 0 && labelIdx.map(i => <text key={i} x={xAt(i)} y={H - 6} textAnchor={n > 2 && i === 0 ? 'start' : n > 2 && i === n - 1 ? 'end' : 'middle'} className="chart-tick">{short(points[i].day)}</text>)}
  </g>;

  const chartProps = {
    width, height: H, role: 'img' as const, tabIndex: 0, onPointerMove: onMove, onPointerLeave: () => setHover(null), onKeyDown: onKey, onBlur: () => setHover(null),
  };
  const total = points.length ? points[points.length - 1].total - startTotal : 0;
  const green = points.filter(p => p.pnl > 0).length;

  return <section ref={wrapRef} className="panel charts-panel">
    <div className="chart-filters" role="group" aria-label="Date range">{RANGES.map(r => <button type="button" key={r.key} className={range === r.key ? 'selected' : ''} aria-pressed={range === r.key} onClick={() => { setRange(r.key); setHover(null); }}>{r.label}</button>)}</div>
    {n === 0 ? <p className="muted">No trading days in this range yet.</p> : <div className="charts-wrap">
      <div className="chart-block">
        <div className="chart-head"><h3>Cumulative trading P&amp;L</h3><p className="muted tiny">Trade results only (deposits and withdrawals left out). {RANGES.find(r => r.key === range)?.label}: <strong className={total >= 0 ? 'positive-text' : 'negative-text'}>{moneyExact(total)}</strong></p></div>
        <div className="chart-box">
          <svg {...chartProps} aria-label={`Cumulative trading P&L over ${n} trading days, ending at ${moneyExact(points[n - 1].total)}. Use the left and right arrow keys to read each day.`}>
            {axes(lineTicks, yLine)}
            {hover !== null && <line x1={xAt(hover)} x2={xAt(hover)} y1={M.top} y2={M.top + plotH} className="chart-crosshair" />}
            <path d={linePath} className="chart-line" />
            {n === 1 && <circle cx={xAt(0)} cy={yLine(points[0].total)} r={4} className="chart-dot" />}
            {hp && hover !== null && <circle cx={xAt(hover)} cy={yLine(hp.total)} r={5} className="chart-dot" />}
          </svg>
          {hp && <div className="chart-tip" style={{ left: tipLeft }}><strong>{moneyExact(hp.total)}</strong><span>Running total · {long(hp.day)}</span></div>}
        </div>
      </div>
      <div className="chart-block">
        <div className="chart-head"><h3>Daily P&amp;L</h3><p className="muted tiny">One bar per trading day: up is a green day, down is a red day. {green} green / {n - green} not green.</p></div>
        <div className="chart-box">
          <svg {...chartProps} aria-label={`Daily P&L for ${n} trading days. ${green} green days. Use the left and right arrow keys to read each day.`}>
            {axes(barTicks, yBar)}
            {points.map((p, i) => {
              const y0 = yBar(0), y1 = yBar(p.pnl), up = p.pnl >= 0;
              const h = Math.max(1, Math.abs(y1 - y0)), x = xAt(i) - barW / 2, r = Math.min(4, barW / 2, h);
              // Rounded on the data end only, square on the zero line.
              const d = up
                ? `M${x},${y0}V${y0 - h + r}Q${x},${y0 - h} ${x + r},${y0 - h}H${x + barW - r}Q${x + barW},${y0 - h} ${x + barW},${y0 - h + r}V${y0}Z`
                : `M${x},${y0}V${y0 + h - r}Q${x},${y0 + h} ${x + r},${y0 + h}H${x + barW - r}Q${x + barW},${y0 + h} ${x + barW},${y0 + h - r}V${y0}Z`;
              return <path key={p.day} d={d} className={`chart-bar ${up ? 'bar-up' : 'bar-down'} ${hover === i ? 'hovered' : ''}`} />;
            })}
          </svg>
          {hp && <div className="chart-tip" style={{ left: tipLeft }}><strong className={hp.pnl >= 0 ? 'positive-text' : 'negative-text'}>{moneyExact(hp.pnl)}</strong><span>Day result · {long(hp.day)}</span></div>}
        </div>
      </div>
      <details className="chart-table"><summary>Table view</summary><div className="table-wrap"><table><thead><tr><th>Day</th><th>Day P&amp;L</th><th>Running total</th></tr></thead><tbody>{[...points].reverse().map(p => <tr key={p.day}><td>{long(p.day)}</td><td className={p.pnl >= 0 ? 'positive-text' : 'negative-text'}>{moneyExact(p.pnl)}</td><td>{moneyExact(p.total)}</td></tr>)}</tbody></table></div></details>
    </div>}
  </section>;
}
