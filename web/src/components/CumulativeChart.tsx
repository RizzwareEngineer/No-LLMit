'use client';

import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { GLIDE_MS, Segmented } from '@/components/Section';
import BandTable from '@/components/BandTable';
import LLMLogo from '@/components/LLMLogo';
import { useOvertakes } from '@/components/overtakes';
import { stack } from '@/lib/endLabels';
import { family, modelColor, openWeights } from '@/lib/families';
import { type Metric, type Points, band, fitRange, series, settledFrom, within } from '@/lib/series';
import { type ModelStats, chips, ciHalf, netColor, signed } from '@/lib/stats';
import { gridTicks, niceTicks, tickText } from '@/lib/ticks';
import { PLAY_MS, type Timeline, onTable, playedAt, sampleAt, syncAttrs, useReplay } from '@/lib/timeline';
import { AXIS, EASE_CURVE, GRID, MUTED, MUTED_RGBA, SHADOW, TEXT, TIP_SHADOW, ZERO_LINE } from '@/lib/tokens';
import { TYPE } from '@/lib/type';

const LEGEND_H = 68;
const GLIDE = { duration: GLIDE_MS / 1000, ease: EASE_CURVE } as const;
const APPEAR = { layout: 'position', transition: GLIDE } as const;
const RANGES = [{ label: 'Last 100', n: 100 }, { label: 'Last 1,000', n: 1000 }, { label: 'All', n: 0 }];
const ALL = { metric: 'bb100' as Exclude<Metric, 'bb'>, range: 0, luck: false, lineup: 'seated' as 'seated' | 'all', license: 'all' as 'all' | 'open' | 'closed', top: 0, families: [] as string[] };
const LABEL_GAP = 10, LABEL_ROOM = 250;
const HALO = '0 0 1px white, 0 0 2px white, 0 0 2px white, 0 0 3px white, 0 0 4px white';
const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter(s => s !== v) : [...list, v]);
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

type Line = { m: ModelStats; points: Points; settled: Points; ev: Points; evSettled: Points };

export default function CumulativeChart({ models, everyone, mini = false, bigBlind, timeline, compact = false }: {
  models: ModelStats[];
  everyone: ModelStats[];
  mini?: boolean;
  bigBlind: number;
  timeline: Timeline | null;
  compact?: boolean;
}) {
  const [filter, setFilter] = useState(ALL);
  const [hidden, setHidden] = useState<string[]>([]);
  const [selected, setSelected] = useState('');
  const sheet = useRef<HTMLDialogElement>(null);
  const { metric, range, luck, lineup, license, top, families } = filter;
  const set = (change: Partial<typeof ALL>) => setFilter(f => ({ ...f, ...change }));

  const rate = metric === 'bb100', unit = rate ? 'bb/100' : metric;
  const pool = lineup === 'all' && everyone.length ? everyone : models;
  const lines = useMemo(() => {
    const onAxis = (m: ModelStats, points: Points) => (timeline ? onTable(timeline, m.name, points, m.hands) : points);
    const listed = pool
      .filter(m => (license === 'all' || openWeights(m.name) === (license === 'open')) && (!families.length || families.includes(family(m.name))))
      .map(m => ({ m, own: series(m, metric, bigBlind), ownEv: series(m, metric, bigBlind, true) }))
      .filter(l => l.own.length);
    const best = listed
      .map(l => ({ ...l, points: onAxis(l.m, l.own) }))
      .filter(l => l.points.length)
      .sort((a, b) => b.points.at(-1)![1] - a.points.at(-1)![1])
      .slice(0, top || undefined);
    const from = metric === 'bb100' ? settledFrom(Math.max(...best.filter(l => !hidden.includes(l.m.name)).map(l => l.m.hands))) : 0;
    return best.map(({ m, own, ownEv, points }): Line => {
      const settled = (line: Points) => onAxis(m, line.filter(([n]) => n >= from));
      return { m, points, settled: settled(own), ev: onAxis(m, ownEv), evSettled: settled(ownEv) };
    });
  }, [pool, license, families, metric, bigBlind, timeline, top, hidden]);
  const lastHand = Math.max(1, ...lines.map(l => l.points.at(-1)![0]));
  const whole = !range || range >= lastHand;
  const sel = lines.find(l => l.m.name === selected && !hidden.includes(selected));
  const halfAt = (m: ModelStats, hand: number) => {
    const n = timeline ? playedAt(timeline, m.name, hand) : hand;
    return rate ? (ciHalf(m) ?? 0) * Math.sqrt(m.hands / Math.max(n, 1)) : band(m, n) * bigBlind;
  };
  const text = (v: number) => (rate ? signed(v) : chips(Math.round(v)));

  const familyNames = [...new Set([...everyone, ...models].map(m => family(m.name)))].sort();
  const inPool = new Set(pool.map(m => family(m.name)));
  const filters = [
    lineup === 'all' && 'All models',
    license !== 'all' && (license === 'open' ? 'Open weights' : 'Proprietary'),
    families.join(', '),
    top && `Top ${top}`,
    !whole && RANGES.find(r => r.n === range)?.label,
  ].filter(Boolean);
  const filterCount = filters.length + Number(!rate) + Number(luck);
  const Row = compact ? SheetRow : Field;
  const controls = (
    <>
      <Row label="Metric">
        <Segmented label="Metric" options={[{ label: 'bb/100', value: 'bb100' as const }, { label: 'Chips', value: 'chips' as const }]} value={metric} onChange={v => set({ metric: v })} />
      </Row>
      <Row label="Hands">
        <Segmented label="Hands shown" options={RANGES.map(r => ({ label: r.label, value: r.n, disabled: r.n > 0 && r.n >= lastHand }))} value={whole ? 0 : range} onChange={v => set({ range: v })} />
      </Row>
      {compact ? (
        <Row label="All-in EV">
          <Segmented label="All-in EV" options={[{ label: 'Off', value: 0 }, { label: 'On', value: 1 }]} value={luck ? 1 : 0} onChange={v => set({ luck: v === 1 })} />
        </Row>
      ) : (
        <Toggles
          label="All-in EV"
          title="Dashed lines: what each model would have won if every all-in were paid out by its odds at that moment. Solid above dashed means it ran lucky."
          items={[{ label: 'All-in EV', on: luck, toggle: () => set({ luck: !luck }) }]}
        />
      )}
      <Row label="Lineup">
        <Segmented label="Lineup" options={[{ label: 'Seated now', value: 'seated' as const }, { label: 'All models', value: 'all' as const, disabled: !everyone.length }]} value={lineup} onChange={v => set({ lineup: v })} />
      </Row>
      <Row label="License">
        <Segmented label="License" options={[{ label: 'All', value: 'all' as const }, { label: 'Open weights', value: 'open' as const }, { label: 'Proprietary', value: 'closed' as const }]} value={license} onChange={v => set({ license: v })} />
      </Row>
      <Row label="Show">
        <Segmented label="Top models" options={[{ label: 'All', value: 0 }, { label: 'Top 5', value: 5 }]} value={top} onChange={v => set({ top: v })} />
      </Row>
      <Row label="Family" full>
        <Toggles label="Family" items={familyNames.map(f => ({ label: f, on: families.includes(f), disabled: !inPool.has(f) && !families.includes(f), toggle: () => set({ families: toggle(families, f) }) }))}>
          {families.length > 0 && <button onClick={() => set({ families: [] })} className="py-s1 text-body underline">Clear</button>}
        </Toggles>
      </Row>
    </>
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {compact && (
        <div className="mb-s2 flex items-center gap-s3 text-body" style={{ color: MUTED }}>
          <span className="min-w-0 flex-1 truncate">{[rate ? 'bb/100' : 'Chips', ...(filters.length ? filters : ['Seated now, every hand']), luck && 'All-in EV'].filter(Boolean).join(' · ')}</span>
          <button
            type="button"
            onClick={() => { sheet.current?.showModal(); sheet.current?.focus(); }}
            aria-haspopup="dialog"
            className="shrink-0 h-11 min-w-11 rounded-full border px-s4 font-semibold bg-white"
            style={{ color: TEXT, borderColor: 'rgba(55, 53, 47, 0.2)' }}
          >
            Filters{filterCount ? ` · ${filterCount}` : ''}
          </button>
          <dialog
            ref={sheet}
            tabIndex={-1}
            aria-label="Trends filters"
            onClick={e => {
              const b = e.currentTarget.getBoundingClientRect();
              if (e.target === e.currentTarget && (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom)) sheet.current?.close();
            }}
            className="phone-sheet outline-none fixed inset-x-0 bottom-0 top-auto m-0 w-full max-w-none max-h-[85svh] overflow-auto rounded-t-xl bg-white px-s4 pt-s3 pb-[calc(var(--spacing-s4)+env(safe-area-inset-bottom))] text-body backdrop:bg-[rgba(15,15,15,0.35)]"
            style={{ color: MUTED }}
          >
            <div aria-hidden className="mx-auto mb-s2 h-1 w-10 rounded-full" style={{ background: 'rgba(55, 53, 47, 0.2)' }} />
            <div className="mb-s2 flex items-center justify-between">
              <h3 className="text-lead font-bold" style={{ color: TEXT }}>Filters</h3>
              <div className="flex items-center gap-s1">
                <button type="button" onClick={() => setFilter(ALL)} className="h-11 px-s3 font-semibold" style={{ color: MUTED }}>Reset</button>
                <button type="button" onClick={() => sheet.current?.close()} className="h-11 px-s3 font-semibold" style={{ color: 'rgb(35, 131, 226)' }}>Done</button>
              </div>
            </div>
            <div className="flex flex-col gap-s3 [&_[role=group]_button]:min-h-10 [&_[role=group]_button]:px-s3 [&_[role=group]]:flex-wrap">{controls}</div>
          </dialog>
        </div>
      )}
      {!mini && !compact && (
        <motion.div {...APPEAR} className="added mb-s2 flex flex-wrap items-start gap-x-s4 gap-y-s2 md:gap-x-s6 md:gap-y-s3 text-body" style={{ color: MUTED }}>{controls}</motion.div>
      )}
      {mini && filters.length > 0 && <div className="-mt-s1 mb-s1 text-small truncate" style={{ color: MUTED }}>{filters.join(' · ')}</div>}
      <Plot
        {...{ lines, hidden, lastHand, rate, unit, text, luck, sel, halfAt, timeline, mini, compact }}
        range={whole ? 0 : range}
        onSelect={name => setSelected(selected === name ? '' : name)}
        onHide={name => setHidden(toggle(hidden, name))}
      />
      {sel && <BandTable caption={`${sel.m.name}: ${rate ? 'bb/100' : 'Chips won'} with 95% band`} unit={unit} rows={sel.points.map(([n, v]) => [n, v, halfAt(sel.m, n)])} text={text} />}
    </div>
  );
}

function Plot({ lines, hidden, lastHand, range, rate, unit, text, luck, sel, halfAt, timeline, mini, compact, onSelect, onHide }: {
  lines: Line[];
  hidden: string[];
  lastHand: number;
  range: number;
  rate: boolean;
  unit: string;
  text: (v: number) => string;
  luck: boolean;
  sel: Line | undefined;
  halfAt: (m: ModelStats, hand: number) => number;
  timeline: Timeline | null;
  mini: boolean;
  compact: boolean;
  onSelect: (name: string) => void;
  onHide: (name: string) => void;
}) {
  const area = useRef<HTMLDivElement>(null), plot = useRef<HTMLDivElement>(null), tip = useRef<HTMLDivElement>(null), layer = useRef<HTMLDivElement>(null);
  const clipId = useId();
  const reduce = useReducedMotion();
  const [{ w, h }, setBox] = useState({ w: 720, h: 300 });
  useLayoutEffect(() => {
    const el = area.current!;
    const measure = () => setBox(b => (b.w === el.clientWidth && b.h === el.clientHeight ? b : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mini]);
  const [hover, setHover] = useState<{ n: number; name: string } | null>(null);
  const [highlight, setHighlight] = useState('');

  const progress = useReplay(p => p), playing = progress < 1 && !!timeline;
  const now = playing ? Math.min(lastHand, progress * timeline.hands) : lastHand;
  const first = Math.min(lastHand - 1, ...lines.map(l => l.points[0][0]));
  const from = range ? Math.max(first, lastHand - range) : first, span = lastHand - from;
  const X1 = playing ? Math.max(now, first + span) : lastHand, X0 = X1 - span;
  const on = useMemo(() => lines.filter(l => !hidden.includes(l.m.name)), [lines, hidden]);
  const fitFrom = playing ? first : from;
  const [Y0, Y1] = useMemo(() => fitRange(on.flatMap(l => [l.settled, luck ? l.evSettled : []]).flatMap(p => within(p, fitFrom, lastHand)).map(p => p[1])), [on, luck, fitFrom, lastHand]);

  const fs = mini ? TYPE.small : TYPE.body, u = fs / TYPE.body;
  const labelText = (v: number) => (rate ? signed(Math.round(v), 0) : text(v));
  const labelW = (name: string, value: string) => (62 + (name.length + value.length) * 8) * u;
  const room = Math.min(compact ? w * 0.3 + 12 : LABEL_ROOM * u, LABEL_GAP + 6 + Math.max(0, ...lines.map(l => labelW(l.m.name, labelText(l.points.at(-1)![1]).padEnd(6)))));
  const left = 10 + fs * 0.62 * (compact ? 7 : 8), top = fs + 14 * u;
  const plotW = Math.max(1, w - left - room), plotH = Math.max(1, h - top - 2 * fs - 18 * u);
  const right = left + plotW, bottom = top + plotH;
  const x = (n: number) => left + ((n - X0) / span) * plotW;
  const y = (v: number) => top + ((Y1 - clamp(v, Y0, Y1)) / (Y1 - Y0)) * plotH;
  const paths = useMemo(() => {
    const path = (points: Points) => points.map(([n, v], i) => `${i ? 'L' : 'M'}${(((n - first) / span) * plotW).toFixed(1)},${(top + ((Y1 - clamp(v, Y0, Y1)) / (Y1 - Y0)) * plotH).toFixed(1)}`).join('');
    return new Map(on.map(l => [l.m.name, {
      line: path(l.points),
      ev: path(l.ev),
      band: (half: Line['points']) => `${path(half.map(([n, v], i) => [n, l.settled[i][1] + v]))}${path(half.map(([n, v], i): [number, number] => [n, l.settled[i][1] - v]).reverse()).replace('M', 'L')}Z`,
    }]));
  }, [on, first, span, plotW, plotH, top, Y0, Y1]);

  const shown = on.filter(l => l.points[0][0] <= now && l.points.at(-1)![0] >= X0);
  const ends = shown.map(({ m, points }) => {
    const hand = Math.min(now, points.at(-1)![0]), v = sampleAt(points, [hand])[0];
    return { name: m.name, points, hand, v, x: x(hand), y: y(v), off: v > Y1 ? -1 : v < Y0 ? 1 : 0, value: labelText(v), grown: hand - points[0][0] >= lastHand / 400 };
  });
  const { order, ring, emphasis } = useOvertakes({
    ends, plot, layer,
    axes: [unit, range, lastHand, playing, ...on.map(l => l.m.name)].join('|'),
    live: playing && !reduce,
    now: (progress * PLAY_MS) / 1000,
    gap: ((Y1 - Y0) / plotH) * 0.5,
  });
  ends.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
  const labelH = 22 * u, labelMax = room - LABEL_GAP;
  const labelYs = stack(ends.map(e => ({ x: e.x + LABEL_GAP, w: Math.min(labelMax, labelW(e.name, e.value)), y: e.y })), labelH + 3 * u, top + labelH / 2, bottom - labelH / 2);

  const start = Math.ceil(Math.max(X0, first)), edge = Math.floor(Math.min(now, X1));
  const hand = hover && hover.n >= start && hover.n <= edge ? hover.n : null;
  const readAt = (n: number) => shown.filter(l => l.points[0][0] <= n).map(l => ({ m: l.m, v: sampleAt(l.points, [n])[0] })).sort((a, b) => b.v - a.v);
  const readout = hand === null ? [] : readAt(hand);
  const hot = shown.find(l => l.m.name === ((hand !== null && hover?.name) || highlight))?.m.name;
  const pick = (e: React.PointerEvent) => {
    const r = plot.current!.getBoundingClientRect();
    const [px, py] = [((e.clientX - r.left) / r.width) * w, ((e.clientY - r.top) / r.height) * h];
    const n = clamp(Math.round(X0 + ((px - left) / plotW) * span), start, edge);
    const near = readAt(n).map(({ m, v }) => ({ name: m.name, d: Math.abs(y(v) - py) })).sort((a, b) => a.d - b.d)[0];
    setHover({ n, name: near?.name ?? '' });
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') return setHover(null);
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const step = Math.max(1, Math.round((edge - start) / 40)), by = e.key === 'ArrowRight' ? step : -step;
    setHover({ n: clamp((hand ?? (by < 0 ? edge + step : start - step)) + by, start, edge), name: hover?.name || sel?.m.name || '' });
  };
  useLayoutEffect(() => {
    if (!tip.current || hand === null) return;
    const tw = tip.current.offsetWidth, at = x(hand) + 12;
    tip.current.style.left = `${clamp(at + tw <= w ? at : at - 24 - tw, left, Math.max(left, w - tw - 4))}px`;
  });

  const yTitle = rate ? 'bb/100' : 'Chips won';
  const label = `${yTitle} over hands played. ${shown.map(({ m, points }) => `${m.name} ${text(points.at(-1)![1])} ${unit} after ${m.hands} hands`).join('; ')}.${sel ? ` Shaded: 95% band for ${sel.m.name}.` : ''}`;
  const hotAt = readout.find(r => r.m.name === hot);
  const said = readout.length ? `Hand ${hand}: ${readout[0].m.name} leads at ${text(readout[0].v)} ${unit}${hotAt && hotAt !== readout[0] ? `; ${hot} ${text(hotAt.v)} ${unit}` : ''}.` : '';
  const front = (name: string) => (name === hot ? 3 : name === sel?.m.name ? 2 : name === emphasis.name ? 1 : 0);
  const dim = (name: string, by: number) => (hot ? (name === hot ? 1 : by) : emphasis.name && name !== emphasis.name ? 1 - 0.3 * emphasis.by : 1);
  const axisText = { fontSize: fs, fill: MUTED_RGBA, className: 'tabular-nums' };
  const interactive = !mini;

  return (
    <div className={`relative w-full flex-1 flex flex-col ${mini ? 'min-h-[100px]' : 'min-h-[160px]'}`} {...syncAttrs(timeline, playing ? Math.floor(progress * timeline.hands) : null)}>
      <div ref={area} className={`relative flex-1 ${mini ? 'min-h-[100px]' : 'min-h-[140px]'}`}>
        <motion.div
          ref={plot}
          layout
          layoutDependency={`${mini}:${w}:${h}`}
          transition={GLIDE}
          className="absolute left-0 top-0 outline-offset-2"
          style={{ width: w, height: h, touchAction: interactive ? 'pan-y pinch-zoom' : undefined }}
          {...(interactive && {
            tabIndex: 0,
            onPointerDown: pick,
            onPointerMove: (e: React.PointerEvent) => e.pointerType !== 'touch' && pick(e),
            onPointerLeave: (e: React.PointerEvent) => e.pointerType !== 'touch' && setHover(null),
            onBlur: () => setHover(null),
            onKeyDown: onKey,
          })}
          role="group"
          aria-label={interactive ? `${label} Left and right arrows step through the hands.` : label}
        >
          <svg className="absolute inset-0" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden>
            <defs><clipPath id={clipId}><rect x={left} y={top - 2} width={clamp(x(now) - left, 0, plotW)} height={plotH + 4} /></clipPath></defs>
            <text {...axisText} x={0} y={fs} fontWeight={600}>{yTitle}</text>
            <text {...axisText} x={left + plotW / 2} y={h - 4} textAnchor="middle" fontWeight={600}>Hands played</text>
            {gridTicks(Y0, Y1).map(t => (
              <g key={t}>
                <line x1={left} x2={right} y1={y(t)} y2={y(t)} stroke={t === 0 ? ZERO_LINE : GRID} />
                <text {...axisText} x={left - 6} y={y(t)} dy="0.32em" textAnchor="end" fontWeight={400}>{tickText(t)}</text>
              </g>
            ))}
            <line x1={left} x2={left} y1={top} y2={bottom} stroke={GRID} />
            {niceTicks(X0, X1, clamp(Math.floor(plotW / 70), 3, 10), true).filter(t => t >= X0 && t <= X1).map(t => (
              <g key={t}>
                <line x1={x(t)} x2={x(t)} y1={bottom} y2={bottom + 4} stroke={AXIS} />
                <text {...axisText} x={x(t)} y={bottom + fs + 6 * u} textAnchor="middle" fontWeight={400}>{tickText(t)}</text>
              </g>
            ))}
            <g clipPath={`url(#${clipId})`}>
              <g transform={`translate(${x(first)},0)`} fill="none" strokeLinejoin="round">
                {sel && <path d={paths.get(sel.m.name)?.band(sel.settled.map(([n]) => [n, halfAt(sel.m, n)]))} fill={modelColor(sel.m.name)} opacity={0.14} />}
                {shown.filter(l => luck || l.m.name === hot).map(({ m }) => (
                  <path key={`ev:${m.name}`} d={paths.get(m.name)!.ev} fill="none" stroke={modelColor(m.name)} strokeWidth={1.5 * u} strokeDasharray="5 4" opacity={!hot || m.name === hot ? 0.7 : 0.2} />
                ))}
                {[...shown].sort((a, b) => front(a.m.name) - front(b.m.name)).map(({ m }) => (
                  <path key={m.name} d={paths.get(m.name)!.line} fill="none" stroke={modelColor(m.name)} strokeWidth={mini ? 1.25 : front(m.name) > 1 ? 3 : m.name === emphasis.name ? 2 + 1.5 * emphasis.by : 2} opacity={m === sel?.m ? 1 : dim(m.name, 0.25)} />
                ))}
              </g>
            </g>
            {ring && ring.hand >= X0 && <circle data-ring={ring.over} cx={x(ring.hand)} cy={y(ring.v)} r={6 * u} fill="white" stroke={modelColor(ring.over)} strokeWidth={2.5 * u} opacity={ring.opacity} />}
            {ends.map((e, i) => (
              <g key={e.name} opacity={hot && hot !== e.name ? 0.3 : 1}>
                {Math.abs(labelYs[i] - e.y) > labelH / 2 && <path d={`M${e.x},${e.y}L${e.x + LABEL_GAP},${labelYs[i]}`} stroke={modelColor(e.name)} strokeDasharray="2 2" fill="none" opacity={0.7} />}
                <path data-tip={e.name} d={e.off ? `M${e.x},${e.y + e.off * 6 * u}l${-5 * u},${-e.off * 9 * u}h${10 * u}z` : `M${e.x - 3.5 * u},${e.y}a${3.5 * u},${3.5 * u} 0 1 0 ${7 * u},0a${3.5 * u},${3.5 * u} 0 1 0 ${-7 * u},0z`} fill={modelColor(e.name)} stroke="white" strokeWidth={1.5 * u} strokeLinejoin="round" style={{ transformBox: 'fill-box', transformOrigin: 'center' }} />
              </g>
            ))}
            {hand !== null && (
              <g pointerEvents="none">
                <line x1={x(hand)} x2={x(hand)} y1={top} y2={bottom} stroke="rgba(55, 53, 47, 0.55)" strokeDasharray="3 3" />
                {readout.map(({ m, v }) => <circle key={m.name} cx={x(hand)} cy={y(v)} r={m.name === hot ? 4.5 : 3} fill={modelColor(m.name)} stroke="white" strokeWidth={1} />)}
              </g>
            )}
          </svg>
          {!on.length && (
            <p className="absolute inset-0 flex items-center justify-center text-body" style={{ color: MUTED }}>
              <span className="bg-white px-s2">{lines.length ? 'Every line is switched off in the legend.' : 'No model matches these filters.'}</span>
            </p>
          )}
          {ends.map((e, i) => (
            <button
              key={e.name}
              data-pill={e.name}
              onClick={() => onSelect(e.name)}
              onPointerMove={ev => ev.stopPropagation()}
              onPointerEnter={() => { setHover(null); setHighlight(e.name); }}
              onPointerLeave={() => setHighlight('')}
              onFocus={() => setHighlight(e.name)}
              onBlur={() => setHighlight('')}
              aria-pressed={sel?.m.name === e.name}
              tabIndex={interactive ? undefined : -1}
              aria-hidden={interactive ? undefined : true}
              className={`absolute flex items-center gap-s1 leading-none text-left tabular-nums font-semibold ${interactive ? '' : 'pointer-events-none'}`}
              style={{ left: e.x + LABEL_GAP, top: labelYs[i] - labelH / 2, height: labelH, maxWidth: labelMax, fontSize: fs, textShadow: HALO, color: modelColor(e.name), opacity: dim(e.name, 0.45) }}
            >
              <span style={{ color: MUTED }}>{i + 1}</span>
              <LLMLogo model={e.name} size={Math.round(15 * u)} />
              <span className={`min-w-0 truncate ${sel?.m.name === e.name ? 'underline underline-offset-2' : ''} ${labelMax - 33 * u - (String(i + 1).length + e.value.length) * 0.62 * fs < 2.6 * fs ? 'sr-only' : ''}`}>{e.name}</span>
              <span className="ml-s1 shrink-0" style={{ color: netColor(e.v) }}>{e.value}</span>
            </button>
          ))}
          <div ref={layer} aria-hidden className="absolute inset-0 pointer-events-none" />
          <div role="status" className="sr-only">{said}</div>
          {readout.length > 0 && (
            <div ref={tip} aria-hidden className="absolute z-10 pointer-events-none rounded bg-white tabular-nums px-s2 py-s2 text-body" style={{ top, boxShadow: TIP_SHADOW }}>
              <div className="font-bold mb-s1" style={{ color: TEXT }}>Hand {hand!.toLocaleString('en-US')}</div>
              {readout.map(({ m, v }) => (
                <div key={m.name} className={`flex items-center gap-s2 whitespace-nowrap leading-5 ${m.name === hot ? 'font-bold' : ''}`} style={{ color: TEXT }}>
                  <span aria-hidden className="inline-block w-2.5 h-2.5 rounded-full" style={{ background: modelColor(m.name) }} />
                  <span className="flex-1 min-w-0">{m.name}</span>
                  <span className="pl-s4" style={{ color: netColor(v) }}>{text(v)} {unit}</span>
                </div>
              ))}
            </div>
          )}
        </motion.div>
      </div>
      {interactive && lines.length > 0 && (
        <motion.div {...APPEAR} role="group" aria-label="Lines shown" className="added mt-s1 flex shrink-0 flex-wrap content-center items-center gap-x-s3 gap-y-s1 text-body" style={{ minHeight: LEGEND_H - 4 }}>
          {lines.map(({ m }) => {
            const drawn = !hidden.includes(m.name);
            return (
              <button
                key={m.name}
                onClick={() => onHide(m.name)}
                onPointerEnter={() => setHighlight(m.name)}
                onPointerLeave={() => setHighlight('')}
                aria-pressed={drawn}
                className="flex items-center gap-s2 rounded px-s1 max-md:min-h-6 transition-opacity duration-300 hover:bg-[rgba(55,53,47,0.06)]"
                style={{ color: drawn ? TEXT : MUTED, textDecoration: drawn ? undefined : 'line-through', opacity: drawn && !shown.some(l => l.m === m) ? 0.4 : 1 }}
              >
                <span aria-hidden className="inline-block w-3 h-[3px] rounded-full" style={{ background: drawn ? modelColor(m.name) : 'rgba(55, 53, 47, 0.25)' }} />
                {m.name}
              </button>
            );
          })}
        </motion.div>
      )}
    </div>
  );
}

function Field({ label, children, full }: { label: string; children: React.ReactNode; full?: boolean }) {
  return <div className={`flex min-w-0 items-start gap-s2 ${full ? 'basis-full' : ''}`}><span className="shrink-0 py-s1">{label}</span>{children}</div>;
}

function SheetRow({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="flex flex-col gap-s2"><span className="caps">{label}</span>{children}</div>;
}

function Toggles({ label, items, title, children }: { label: string; items: { label: string; on: boolean; disabled?: boolean; toggle: () => void }[]; title?: string; children?: React.ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex min-w-0 flex-wrap items-start gap-s1 text-body">
      {items.map(o => (
        <button
          key={o.label}
          onClick={o.toggle}
          disabled={o.disabled}
          aria-pressed={o.on}
          title={title}
          data-chip
          className="rounded px-s2 py-s1 font-semibold disabled:opacity-40"
          style={o.on ? { background: 'white', color: TEXT, boxShadow: SHADOW } : { background: 'rgba(55, 53, 47, 0.06)', color: MUTED }}
        >
          {o.label}
        </button>
      ))}
      {children}
    </div>
  );
}
