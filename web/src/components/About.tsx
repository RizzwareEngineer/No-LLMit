'use client';

import { ArrowDown, ArrowUpRight, ArrowsClockwise, Eye, Heart, Question, X } from '@phosphor-icons/react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useRouter } from 'next/navigation';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import LLMLogo from '@/components/LLMLogo';
import StatsButton from '@/components/StatsButton';
import { BAR_PILL } from '@/components/StickyBar';
import { CARD_SHADOW, NEXT_BUTTON, NEXT_STYLE, OPEN_STATS, PILL_MIN, pageTo } from '@/components/Section';
import { BLUE, MUTED, TEXT, netColor, signed } from '@/lib/stats';
import { familyColor } from '@/lib/families';
import { EXAMPLE_REPLY, EXAMPLE_USER_PROMPT, SYSTEM_PROMPT } from '@/lib/systemPrompt';
import { LABEL, RULE, SPONSORS, Waitlist } from '@/components/about/content';
import { LiveTable, useLive, type Mark } from '@/components/about/live';
import { ABOUT_STEP } from '@/components/about/goodToKnow';
import { NO_TURNS, aboutTurns, followStep, type LiveStep, datasetRow, exampleDecision, promptShown, replySegs, replyShown, type AboutDecision, type ReplyPart } from '@/lib/aboutTurn';
import {
  DATA_COLS, EMPTY_LOG, SECTION_LABEL, bandRange, cellText, chartModels, datasetColumns, logDecisions, newestOn, promptSections, rateBand, rowLabel, rowPreview, ticks,
  type BandPoint, type ColKey, type DataRow, type PromptSection,
} from '@/lib/aboutData';
import { NO_SPOT, spotlight } from '@/lib/aboutSpot';
import { GOOD_TO_KNOW, STEPS, detailAfter, sheetSide, stepInfo, type DetailEvent, type Side, type Step } from '@/lib/aboutSteps';
import { TAGLINE } from '@/lib/copy';

const EXAMPLE = exampleDecision(EXAMPLE_USER_PROMPT, EXAMPLE_REPLY);
const HEAD = 32, CUE = 24 + 40, GAP = 24, PAD = 16, STATUS = 36, CAPTION = 12 + 76, TABLE = { w: 1000, h: 535 };
const LIT_TEXT = { background: 'rgba(35, 131, 226, 0.18)', color: TEXT } as const;
const DIM = 'opacity-35';
const STRONG_TEXT = { background: 'rgba(35, 131, 226, 0.28)', color: TEXT, boxShadow: `inset 0 -2px 0 ${BLUE}` } as const;
const QUIET_TEXT = { background: 'rgba(35, 131, 226, 0.05)' } as const;
const BOX = { background: 'rgba(55, 53, 47, 0.04)', color: TEXT } as const;
const EASE = [0.22, 1, 0.36, 1] as const;
const FADE_MS = 300;
const WAITLIST_INPUT = 'about-dataset-waitlist';

const tight = (sel: string, part?: string, strong = false): Mark => ({ n: '', sel, all: true, look: 'tight', part, strong });
const NAMES = '[data-seat] [data-seat-top] [data-lod-text] > :first-child';
const LOGOS = '[data-seat] [data-lod-logo]';
const STACKS = '[data-seat] [data-seat-top] [data-lod-text] > :nth-child(2)';
const BETS = '[data-bet]';
const BOARD = '[data-felt-cards] [role=img]';
const POT = '[data-lod-pot]';
const seat = (i: number) => `[data-seat="${i}"]`;

type PromptHot = 'system' | PromptSection;
function promptMarks(k: PromptHot, a: number): Mark[] {
  const me = a >= 0 ? seat(a) : null;
  const m = (sel: string, part: string) => tight(sel, part, true);
  switch (k) {
    case 'system': return [m(NAMES, 'name'), m(LOGOS, 'logo')];
    case 'blinds': return [m('[data-blinds]', 'blinds')];
    case 'stacks': return [m(STACKS, 'stacks')];
    case 'you': return me ? [m(`${me} [data-lod-logo]`, 'you'), m(`${me} [data-seat-top] [data-lod-text] > :first-child`, 'you'), m(`${me} [data-position]`, 'you'), m(`${me} [data-hole]`, 'you')] : [];
    case 'action': return [m('[data-seat] [data-action]', 'action'), m(BOARD, 'action'), m(POT, 'action')];
    case 'legal': return [m(BETS, 'legal'), ...(me ? [m(`${me} [data-seat-top] [data-lod-text] > :nth-child(2)`, 'legal')] : [])];
    case 'other': return [];
  }
}
function promptPartAt(t: Element, a: number): PromptHot | null {
  if (t.closest('[data-blinds]')) return 'blinds';
  if (t.closest('[data-lod-pot], [data-felt-cards]')) return 'action';
  if (t.closest('[data-bet]')) return 'legal';
  const s = t.closest('[data-seat]');
  if (!s) return null;
  const mine = s.getAttribute('data-seat') === String(a);
  if (t.closest('[data-action]')) return 'action';
  if (mine && t.closest('[data-position], [data-hole], [data-lod-logo], [data-seat-top] [data-lod-text] > :first-child')) return 'you';
  if (t.closest('[data-seat-chips], [data-seat-top] [data-chips]')) return 'stacks';
  if (t.closest('[data-lod-logo], [data-seat-top] [data-lod-text] > :first-child')) return 'system';
  return null;
}
function replyMarks(k: ReplyPart | null, r: number): Mark[] {
  const act = r >= 0 ? [tight(`${seat(r)} [data-action] || ${seat(r)} [data-bubble]`, 'action', !!k)] : [];
  const reason = tight('[data-lcp="caption-reason"]', 'reason', !!k);
  if (k === 'reason') return [reason];
  if (k) return act;
  return [...act, reason];
}

const hover = (k: string, onHot: (k: string | null, on: boolean) => void) => ({
  onPointerEnter: () => onHot(k, true),
  onPointerLeave: (e: React.PointerEvent) => { if (e.pointerType !== 'touch') onHot(k, false); },
});

function Part({ k, lit, attr, onHot, children }: { k: string; lit: boolean | 'strong'; attr: string; onHot: (k: string | null, on: boolean) => void; children: React.ReactNode }) {
  return (
    <span {...{ [attr]: k }} data-lit={lit || undefined} {...hover(k, onHot)} onClick={() => onHot(k, true)}
      className="rounded-sm cursor-default motion-safe:transition-[background-color] [box-decoration-break:clone]" style={lit === 'strong' ? STRONG_TEXT : lit ? LIT_TEXT : QUIET_TEXT}>
      {children}
    </span>
  );
}

function Block({ id, title, note, lit = false, dim = false, onHot, pre = true, children }: { id: string; title?: string; note?: string; lit?: boolean; dim?: boolean; onHot?: (on: boolean) => void; pre?: boolean; children: React.ReactNode }) {
  return (
    <section data-prompt={id} data-lit={lit || undefined} aria-labelledby={title ? `about-${id}` : undefined}
      onPointerEnter={onHot && (() => onHot(true))}
      onPointerLeave={onHot && (e => { if (e.pointerType !== 'touch') onHot(false); })}
      className={`flex flex-col gap-s2 min-w-0 motion-safe:transition-opacity ${dim ? DIM : ''}`}>
      {title && <h4 id={`about-${id}`} data-prompt-title className="flex items-baseline gap-s2 text-small font-medium uppercase tracking-wider whitespace-nowrap motion-safe:transition-colors" style={{ color: lit ? BLUE : MUTED }}>
        <span>{title}</span>
        {note && <span className="normal-case tracking-normal font-normal truncate">{note}</span>}
      </h4>}
      <div data-prompt-text className={`px-s3 py-s2 rounded-r text-body leading-normal break-words border-l-2 motion-safe:transition-colors ${pre ? 'whitespace-pre-wrap' : ''}`}
        style={{ ...BOX, borderColor: lit ? BLUE : 'transparent' }}>
        {children}
      </div>
    </section>
  );
}

function Sponsor() {
  return (
    <a href={SPONSORS} target="_blank" rel="noopener noreferrer" data-sponsor
      className="shrink-0 flex items-center gap-s2 rounded-full px-s4 h-9 text-body font-medium text-white shadow-sm hover:brightness-110 transition-[filter] whitespace-nowrap"
      style={{ background: BLUE }}>
      <Heart size={15} weight="fill" aria-hidden />
      Keep the tables running
      <ArrowUpRight size={13} weight="bold" aria-hidden />
    </a>
  );
}

function StatusLine() {
  const { gameState: gs } = useLive();
  return (
    <div data-status-row className={`mb-s1 flex items-center gap-s2 h-8 md:pr-[180px] text-body tabular-nums whitespace-nowrap shrink-0 ${gs ? '' : 'invisible'}`} style={{ color: MUTED }}>
      <span data-hand-no className="font-medium" style={{ color: TEXT }}>Hand #{gs?.handNumber ?? 0}</span>
      <span aria-hidden>·</span>
      <span data-blinds>Blinds {gs?.stakes.smallBlind ?? 0}/{gs?.stakes.bigBlind ?? 0}</span>
      <span aria-hidden>·</span>
      <span className="capitalize">{gs?.street ?? ''}</span>
    </div>
  );
}

function useTurns(): { asked: AboutDecision; answered: AboutDecision } {
  const { gameState, displayState, tableKey } = useLive();
  const [turns, setTurns] = useState(NO_TURNS);
  const next = aboutTurns(turns, tableKey, gameState, displayState);
  if (next !== turns) setTurns(next);
  return { asked: promptShown(next, EXAMPLE), answered: replyShown(next, EXAMPLE) };
}

function useDataLog() {
  const { tables } = useLive();
  const [log, setLog] = useState(EMPTY_LOG);
  const next = logDecisions(log, tables.map(t => ({ key: t.key, gameState: t.gameState, display: t.display })));
  if (next !== log) setLog(next);
  return next;
}

function FollowLive({ pinned, onFollow }: { pinned: boolean; onFollow: () => void }) {
  return (
    <span className="text-body whitespace-nowrap min-w-[150px] text-right">
      {pinned ? (
        <button type="button" data-follow-live onClick={onFollow} className="font-medium hover:underline" style={{ color: BLUE }}>Follow the live hand</button>
      ) : (
        <span className="inline-flex items-center gap-s2" style={{ color: MUTED }}>
          <span aria-hidden className="size-1.5 rounded-full bg-[rgb(224,62,62)] motion-safe:animate-pulse" />
          <span aria-hidden>Live</span>
          <span className="sr-only">Following the live hand</span>
        </span>
      )}
    </span>
  );
}

const COL_W: Record<ColKey, string> = {
  model: 'w-[112px]', table: 'w-[84px]', hand: 'w-[44px]', input: '', action: 'w-[48px]', amount: 'w-[56px]', reason: '',
};
const RIGHT: ColKey[] = ['amount'];

function Cell({ r, k }: { r: DataRow; k: ColKey }) {
  const t = cellText(r, k);
  switch (k) {
    case 'model': return <span className="flex items-center gap-s1 min-w-0"><LLMLogo model={r.model} size={14} /><span translate="no" title={t} className="truncate font-medium">{t}</span></span>;
    case 'table': case 'reason': return <span className="block truncate" title={t} style={{ color: MUTED }}>{t}</span>;
    default: return <span className="block truncate">{t}</span>;
  }
}

type Peek = { key: string; text: string; by: 'hover' | 'click'; top?: number; bottom?: number; max: number };

function FrameHead({ children }: { children: React.ReactNode }) {
  return <div className="mb-s1 flex items-center gap-s3 h-8 md:pr-[180px] max-md:pr-[150px] shrink-0 min-w-0 whitespace-nowrap">{children}</div>;
}

function DatasetView({ log, lit, hands }: { log: ReturnType<typeof useDataLog>; lit: string | null; hands: number | null }) {
  const cols = datasetColumns(log.rows);
  const root = useRef<HTMLDivElement>(null);
  const [peek, setPeek] = useState<Peek | null>(null);
  const litRow = log.rows.find(r => r.key === lit);
  const open = (r: DataRow, cell: HTMLElement, by: Peek['by']) => {
    const box = root.current;
    const tr = cell.closest('tr');
    if (!box || !tr) return;
    const b = box.getBoundingClientRect(), t = tr.getBoundingClientRect(), z = box.offsetWidth ? b.width / box.offsetWidth : 1;
    const below = (b.bottom - t.bottom) / z, above = (t.top - b.top) / z;
    setPeek(below >= 200 || below >= above
      ? { key: r.key, text: r.input, by, top: (t.bottom - b.top) / z + 4, max: below - 4 }
      : { key: r.key, text: r.input, by, bottom: (b.bottom - t.top) / z + 4, max: above - 4 });
  };
  const toggle = (r: DataRow, cell: HTMLElement) => {
    if (!r.input) return;
    if (peek?.key === r.key && peek.by === 'click') setPeek(null);
    else open(r, cell, 'click');
  };
  const order = log.rows.map(r => r.key).join('|');
  useLayoutEffect(() => {
    if (!peek) return;
    const r = log.rows.find(x => x.key === peek.key);
    const cell = root.current?.querySelector<HTMLElement>(`[data-input-cell="${CSS.escape(peek.key)}"]`);
    if (!r || !cell) setPeek(null);
    else open(r, cell, peek.by);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order]);
  const leave = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') return;
    const to = e.relatedTarget;
    if (to instanceof Node && root.current?.querySelector('[data-input-peek]')?.contains(to)) return;
    if (to instanceof Element && to.closest('[data-input-cell]')?.getAttribute('data-input-cell') === peek?.key) return;
    setPeek(null);
  };
  return (
    <div ref={root} data-dataset className="relative h-full flex flex-col min-h-0">
      <FrameHead>
        <h3 className={LABEL} style={{ color: MUTED }}>The dataset</h3>
        <span data-lit-label className="text-body font-medium tabular-nums truncate" style={{ color: BLUE }}>{litRow ? rowLabel(litRow.hand, litRow.turn) : ''}</span>
      </FrameHead>
      <div className="min-h-0 flex-1 flex flex-col gap-s2 [container-type:size]">
        <div className="min-h-0 overflow-hidden rounded-lg" style={{ boxShadow: `inset 0 0 0 1px ${RULE}` }}>
          <table aria-label="The dataset" className="w-full table-fixed text-small tabular-nums">
            <thead>
              <tr className="h-8 text-left" style={{ color: MUTED, boxShadow: `inset 0 -1px 0 ${RULE}` }}>
                {cols.map(k => {
                  const c = DATA_COLS.find(x => x.k === k)!;
                  return <th key={k} scope="col" data-col={k} title={c.field} className={`${COL_W[k]} px-s1 first:pl-s2 last:pr-s2 font-medium whitespace-nowrap ${RIGHT.includes(k) ? 'text-right' : ''}`}>{c.label}</th>;
                })}
              </tr>
            </thead>
            <tbody>
              {log.rows.map(r => {
                const on = r.key === lit;
                return (
                  <motion.tr key={r.key} data-dataset-row={r.key} data-lit={on || undefined}
                    initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3, ease: EASE }}
                    className="h-[clamp(32px,8cqh,44px)]" style={{ boxShadow: `inset 0 -1px 0 ${RULE}${on ? `, inset 2px 0 0 ${BLUE}` : ''}`, ...(on ? { background: 'rgba(35, 131, 226, 0.08)' } : null) }}>
                    {cols.map(k => (k === 'input' ? (
                      <td key={k} data-input-cell={r.key} aria-expanded={peek?.key === r.key} tabIndex={r.input ? 0 : undefined}
                        onPointerEnter={e => { if (e.pointerType !== 'touch' && r.input && peek?.key !== r.key) open(r, e.currentTarget, 'hover'); }} onPointerLeave={leave}
                        onClick={e => toggle(r, e.currentTarget)}
                        onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); setPeek(null); } if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(r, e.currentTarget); } }}
                        className="px-s1 cursor-pointer outline-none focus-visible:[outline:2px_solid_rgb(35,131,226)]"
                        style={peek?.key === r.key ? { background: 'rgba(35, 131, 226, 0.16)' } : undefined}>
                        <span className="block truncate underline decoration-dotted decoration-[rgba(55,53,47,0.4)] underline-offset-2">{cellText(r, k)}</span>
                      </td>
                    ) : (
                      <td key={k} className={`px-s1 first:pl-s2 last:pr-s2 ${RIGHT.includes(k) ? 'text-right' : ''}`}><Cell r={r} k={k} /></td>
                    )))}
                  </motion.tr>
                );
              })}
            </tbody>
          </table>
          {!log.rows.length && <p className="px-s2 py-s3 text-body" style={{ color: MUTED }}>No decisions yet; each one arrives here as a model acts.</p>}
        </div>
        <p data-dataset-count className="text-body tabular-nums text-right" style={{ color: MUTED }}>
          {hands !== null ? `${hands.toLocaleString('en-US')} hands recorded` : 'Hands recorded arrive with the stats.'}
        </p>
      </div>
      <div className="mt-auto pt-s3 shrink-0"><Waitlist id={WAITLIST_INPUT} /></div>
      {peek && (
        <div data-input-peek role="tooltip" onPointerLeave={leave}
          className="absolute inset-x-0 z-20 flex flex-col gap-s1 rounded-lg bg-white px-s3 py-s2 text-small leading-normal"
          style={{ top: peek.top, bottom: peek.bottom, maxHeight: peek.max, boxShadow: `${CARD_SHADOW}, 0 0 0 1.5px ${BLUE}` }}>
          <span className="font-medium uppercase tracking-wider" style={{ color: MUTED }}>User prompt sent</span>
          <p className="min-h-0 overflow-auto whitespace-pre-wrap break-words">{peek.text}</p>
        </div>
      )}
    </div>
  );
}

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const e = ref.current;
    if (!e) return;
    const read = () => setSize(s => (s.w === e.clientWidth && s.h === e.clientHeight ? s : { w: e.clientWidth, h: e.clientHeight }));
    const ro = new ResizeObserver(read);
    ro.observe(e);
    read();
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

const CHART_MIN = 140, CHART_PAD = { r: 8, t: 8, b: 22 };
function BandChart({ series }: { series: { name: string; color: string; pts: BandPoint[] }[] }) {
  const [ref, { w, h }] = useSize<HTMLDivElement>();
  const nMax = Math.max(1, ...series.flatMap(s => s.pts.map(p => p.n)));
  const nMin = Math.min(nMax, ...series.map(s => s.pts[0]?.n ?? nMax));
  const [lo, hi] = bandRange(series.map(s => s.pts));
  const ys = ticks(lo, hi, 4);
  const left = 10 + 7 * Math.max(...ys.map(t => signed(t, 0).length));
  const iw = Math.max(1, w - left - CHART_PAD.r), ih = Math.max(1, h - CHART_PAD.t - CHART_PAD.b);
  const x = (n: number) => left + (nMax === nMin ? iw : ((n - nMin) / (nMax - nMin)) * iw);
  const y = (v: number) => CHART_PAD.t + (1 - (v - lo) / (hi - lo)) * ih;
  const line = (pts: BandPoint[], f: (p: BandPoint) => number) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.n).toFixed(1)},${y(f(p)).toFixed(1)}`).join('');
  const area = (pts: BandPoint[]) => `${line(pts, p => p.hi)}${[...pts].reverse().map(p => `L${x(p.n).toFixed(1)},${y(p.lo).toFixed(1)}`).join('')}Z`;
  const xs = nMax - nMin < 2 ? [nMax] : [nMin, Math.round((nMin + nMax) / 2), nMax];
  return (
    <div ref={ref} data-band-chart className="w-full flex-1 min-h-0" style={{ minHeight: CHART_MIN }}>
      {w > 0 && h > 0 && (
        <svg width={w} height={h} role="img" aria-label="Running BB per 100 with its range, by hands played" className="block overflow-visible">
          {ys.map(t => (
            <g key={t}>
              <line x1={left} x2={w - CHART_PAD.r} y1={y(t)} y2={y(t)} stroke={t === 0 ? 'rgba(55, 53, 47, 0.4)' : 'rgba(55, 53, 47, 0.12)'} strokeWidth={1} />
              <text x={left - 6} y={y(t)} dy="0.32em" textAnchor="end" fontSize="var(--text-small)" fill={MUTED} className="tabular-nums">{signed(t, 0)}</text>
            </g>
          ))}
          {xs.map((n, i) => (
            <text key={i} x={x(n)} y={h - 6} textAnchor={i === xs.length - 1 ? 'end' : i === 0 ? 'start' : 'middle'} fontSize="var(--text-small)" fill={MUTED} className="tabular-nums">
              {n.toLocaleString('en-US')}{i === xs.length - 1 ? ' hands' : ''}
            </text>
          ))}
          {series.map(s => <path key={`a${s.name}`} data-band={s.name} d={area(s.pts)} fill={s.color} fillOpacity={0.14} />)}
          {series.map(s => <path key={`l${s.name}`} data-line={s.name} d={line(s.pts, p => p.mid)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" />)}
        </svg>
      )}
    </div>
  );
}

function StatsView({ acting, onStats }: { acting: string | null; onStats: () => void }) {
  const { stats, tables } = useLive();
  const picked = stats ? chartModels(stats.models, acting) : [];
  const series = picked.map(m => ({ name: m.name, color: familyColor(m.name) ?? BLUE, pts: rateBand(m) }));
  const figures: [string, string][] = [
    ['Hands recorded', stats ? stats.scope.hands.toLocaleString('en-US') : '–'],
    ['Models', stats ? String(stats.models.length) : '–'],
    ['Tables', tables.length ? String(tables.length) : '–'],
  ];
  return (
    <div data-stats-view className="h-full flex flex-col min-h-0">
      <FrameHead>
        <h3 className={LABEL} style={{ color: MUTED }}>BB per 100</h3>
        <span data-band-legend className={`flex items-center gap-s2 text-body ${series.length ? '' : 'invisible'}`} style={{ color: MUTED }}>
          <span aria-hidden className="w-4 h-3 rounded-sm" style={{ background: series[0]?.color ?? MUTED, opacity: 0.25 }} />
          range
        </span>
      </FrameHead>
      <div className="flex-1 min-h-0 flex flex-col gap-s2">
        {series.length ? <BandChart series={series} /> : <div className="flex-1 grid place-items-center text-body" style={{ minHeight: CHART_MIN, color: MUTED }}>The stats arrive with the stream.</div>}
        <ul className="flex flex-col shrink-0">
          {picked.map((m, i) => (
            <li key={m.name} data-band-model={m.name} className="flex items-center gap-s2 h-7 text-body tabular-nums">
              <span aria-hidden className="w-3 h-0.5 rounded-full shrink-0" style={{ background: series[i].color }} />
              <LLMLogo model={m.name} size={16} />
              <span translate="no" className="font-bold truncate">{m.name}</span>
              <span style={{ color: MUTED }}>{i === 0 ? 'leads' : 'acting'}</span>
              <span className="ml-auto font-bold" style={{ color: netColor(m.bb100) }}>{signed(m.bb100, 1)}</span>
              <span className="whitespace-nowrap max-md:hidden" style={{ color: MUTED }}>{m.bb100_ci ? `${signed(m.bb100_ci[0], 0)} to ${signed(m.bb100_ci[1], 0)}` : ''}</span>
              <span className="w-24 text-right whitespace-nowrap max-md:hidden" style={{ color: MUTED }}>{m.hands.toLocaleString('en-US')} hands</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="shrink-0 mt-s3 pt-s3 flex flex-wrap items-end justify-between gap-s4" style={{ boxShadow: `inset 0 1px 0 ${RULE}` }}>
        <dl className="flex gap-s8 max-md:gap-s4">
          {figures.map(([k, v]) => (
            <div key={k} data-figure className="flex flex-col">
              <dt className="text-body" style={{ color: MUTED }}>{k}</dt>
              <dd className="text-title leading-8 font-bold tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
        <StatsButton up onClick={onStats} data-about-stats />
      </div>
    </div>
  );
}

function DetailAction({ step, open, onToggle, ref }: { step: Step; open: boolean; onToggle: () => void; ref: React.Ref<HTMLButtonElement> }) {
  const info = stepInfo(step);
  const Icon = step === 4 ? Question : Eye;
  return (
    <button ref={ref} type="button" data-detail-action={step} aria-expanded={open} aria-controls={`about-detail-${step}`} onClick={onToggle}
      className={`${BAR_PILL} gap-s2 bg-white hover:bg-[rgba(35,131,226,0.08)]`} style={{ color: BLUE, borderColor: BLUE }}>
      <Icon size={15} weight="bold" aria-hidden />
      {info.detail}
    </button>
  );
}

function Sheet({ step, side, note, onClose, children }: { step: Step; side: Side; note?: string; onClose: () => void; children: React.ReactNode }) {
  const info = stepInfo(step);
  const reduce = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.focus({ preventScroll: true }); }, []);
  const part = info.cover === 'side';
  const from = part ? { opacity: 0, x: side === 'left' ? -16 : 16 } : { opacity: 0, y: -12 };
  const place = part
    ? `md:top-[52px] md:w-[45%] md:max-h-[calc(100%-68px)] ${side === 'left' ? 'md:left-s4' : 'md:right-s4'}`
    : 'md:top-s4 md:inset-x-s4 md:max-h-[calc(100%-32px)]';
  return (
    <motion.div ref={ref} role="dialog" aria-labelledby={`about-detail-${step}-title`} id={`about-detail-${step}`} data-detail={step} data-cover={info.cover} data-side={part ? side : undefined} tabIndex={-1}
      initial={from} animate={{ opacity: 1, x: 0, y: 0 }} exit={from} transition={reduce ? { duration: 0 } : { duration: 0.24, ease: EASE }}
      className={`z-50 flex flex-col bg-white outline-none rounded-lg md:absolute md:h-fit ${place} max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:max-h-[80svh] max-md:rounded-b-none`}
      style={{ boxShadow: 'rgba(15, 15, 15, 0.1) 0px 0px 0px 1px, rgba(15, 15, 15, 0.12) 0px 8px 28px' }}>
      <div className="flex items-center justify-between gap-s3 h-8 shrink-0 mx-s4 mt-s3 mb-s2">
        <h3 id={`about-detail-${step}-title`} className="flex items-baseline gap-s2 min-w-0 whitespace-nowrap">
          <span className="text-lead font-bold">{info.sheet}</span>
          {note && <span data-detail-note className="text-body truncate" style={{ color: MUTED }}>{note}</span>}
        </h3>
        <button type="button" data-detail-close onClick={onClose} aria-label={`Close ${info.sheet.toLowerCase()}`}
          className="grid place-items-center size-8 -mr-s2 shrink-0 rounded-full hover:bg-[rgba(55,53,47,0.06)] outline-none focus-visible:[outline:2px_solid_rgb(35,131,226)]" style={{ color: TEXT }}>
          <X size={16} weight="bold" aria-hidden />
        </button>
      </div>
      <div data-detail-body className="panel-scroll min-h-0 overflow-auto px-s4 pb-s4 [--bar-k:1]">{children}</div>
    </motion.div>
  );
}

export default function About({ heading = 'h2', room = 76 }: { heading?: 'h1' | 'h2'; room?: number }) {
  const router = useRouter();
  const g = useLive();
  const { actor, gameState, displayState, stats, tableKey } = g;
  const [live, setLive] = useState<LiveStep>(1);
  const seen = followStep(live, displayState);
  if (seen !== live) setLive(seen);
  const [pinned, setPinned] = useState<Step | null>(null);
  const view: Step = pinned ?? live;
  const { asked, answered } = useTurns();
  const log = useDataLog();
  const r = answered.real ? answered.seat : actor;
  const a = asked.real ? asked.seat : actor;
  const [hotAt, setHotAt] = useState<{ view: Step; k: string } | null>(null);
  const hot = hotAt?.view === view ? hotAt.k : null;
  const onHot = (k: string | null, on: boolean) => setHotAt(h => (on && k ? { view, k } : h?.k === k ? null : h));
  const acting = answered.real ? answered.player : gameState?.players[actor]?.name ?? null;
  const onTable = view <= 2;
  const [tableKept, setTableKept] = useState(onTable);
  if (onTable && !tableKept) setTableKept(true);
  useEffect(() => {
    if (onTable) return;
    const t = setTimeout(() => setTableKept(false), FADE_MS + 20);
    return () => clearTimeout(t);
  }, [onTable]);
  const [detail, setDetail] = useState<Step | null>(null);
  const [side, setSide] = useState<Side>('left');
  const frame = useRef<HTMLDivElement>(null);
  const [shownView, setShownView] = useState(view);
  if (shownView !== view) {
    setShownView(view);
    const next = detailAfter(detail, { kind: 'step', step: view });
    if (next !== detail) setDetail(next);
  }
  const actions = useRef<Partial<Record<Step, HTMLButtonElement | null>>>({});
  const send = (e: DetailEvent) => {
    if (e.kind === 'toggle') {
      setPinned(e.step);
      const f = frame.current, who = e.step === 1 ? a : r;
      const at = f && who >= 0 ? f.querySelector(`[data-picture="table"] ${seat(who)} [data-lod-logo]`)?.getBoundingClientRect() : null;
      const box = f?.getBoundingClientRect();
      setSide(sheetSide(at && box ? at.left + at.width / 2 - box.left : null, box?.width ?? 0));
    }
    const next = detailAfter(detail, e);
    setDetail(next);
    if (next === null && e.kind !== 'step') actions.current[e.step]?.focus({ preventScroll: true });
  };
  const sendRef = useRef(send);
  useLayoutEffect(() => { sendRef.current = send; });
  useEffect(() => {
    if (detail === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      sendRef.current({ kind: 'escape', step: detail });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [detail]);
  const [asked3, setAsked3] = useState(0);
  useEffect(() => {
    const go = (e: Event) => {
      setPinned((e as CustomEvent<Step>).detail);
      setAsked3(n => n + 1);
    };
    window.addEventListener(ABOUT_STEP, go);
    return () => window.removeEventListener(ABOUT_STEP, go);
  }, []);
  useEffect(() => {
    if (!asked3) return;
    const t = setTimeout(() => document.getElementById(WAITLIST_INPUT)?.focus({ preventScroll: true }), FADE_MS);
    return () => clearTimeout(t);
  }, [asked3]);

  const spot = spotlight(gameState, displayState);
  const marks: Mark[] =
    view === 1 ? (hot ? promptMarks(hot as PromptHot, a) : [])
    : view === 2 ? replyMarks(hot as ReplyPart | null, r)
    : [];
  const fromTable = (t: Element) => {
    const k = view === 1 ? promptPartAt(t, a)
      : view === 2 ? (t.closest('[data-caption]') ? 'reason' : r >= 0 && t.closest(`${seat(r)} [data-action]`) ? 'action' : null)
      : null;
    setHotAt(k ? { view, k } : null);
  };
  const toStats = () => {
    if (heading === 'h2') { pageTo('stats'); return; }
    try { sessionStorage.setItem(OPEN_STATS, '1'); } catch {}
    router.push('/');
  };

  const row = datasetRow(answered);
  const litKey = answered.real && log.rows.some(x => x.key === answered.key) ? answered.key : newestOn(log, tableKey);
  const H = heading === 'h1' ? 'h1' : 'h2';
  const sections = promptSections(asked.prompt);
  const close = (step: Step) => () => send({ kind: 'close', step });

  const sheets: Record<Step, React.ReactNode> = {
    1: (
      <Sheet step={1} side={side} note={asked.real ? `sent to ${asked.player}` : 'an example'} onClose={close(1)}>
        <div className="flex flex-col gap-s4">
          <Block id="system" title="System prompt" lit={hot === 'system'} dim={!!hot && hot !== 'system'} onHot={on => onHot('system', on)}>
            {SYSTEM_PROMPT}
          </Block>
          <Block id="user" title="User prompt" lit={!!hot && hot !== 'system'} dim={hot === 'system'} pre={false}>
            <div className="flex flex-col gap-s3">
              {sections.map((s, i) => (
                <section key={i} data-prompt-section={s.id} data-lit={hot === s.id || undefined} {...hover(s.id, onHot)} onClick={() => onHot(s.id, true)}
                  className={`flex flex-col gap-s1 rounded -mx-s1 px-s1 motion-safe:transition-[background-color,opacity] ${hot && hot !== 'system' && hot !== s.id ? DIM : ''}`}
                  style={hot === s.id ? { ...LIT_TEXT, boxShadow: `inset 3px 0 0 ${BLUE}` } : undefined}>
                  <h5 className="text-small font-medium uppercase tracking-wider" style={{ color: hot === s.id ? BLUE : MUTED }}>{SECTION_LABEL[s.id]}</h5>
                  <p className="whitespace-pre-wrap">{s.text}</p>
                </section>
              ))}
            </div>
          </Block>
        </div>
      </Sheet>
    ),
    2: (
      <Sheet step={2} side={side} note={answered.real ? `from ${answered.player}` : 'an example'} onClose={close(2)}>
        <Block id="reply" lit>
          {replySegs(answered.reply ?? '').map((line, i) => (
            <span key={i} className={`motion-safe:transition-opacity ${hot && !line.some(x => x.part === hot) ? DIM : ''}`}>
              {i > 0 && '\n'}
              {line.map((s, j) => (s.part ? <Part key={j} k={s.part} attr="data-reply-part" lit={!hot || (hot === s.part && 'strong')} onHot={onHot}>{s.text}</Part> : <span key={j}>{s.text}</span>))}
            </span>
          ))}
        </Block>
      </Sheet>
    ),
    3: (
      <Sheet step={3} side={side} note={rowPreview(answered.hand, answered.turn, answered.action, answered.amount)} onClose={close(3)}>
        <Block id="row">
          <span data-dataset-json className="block">
            {'{\n'}
            {row.map(([k, v, real], i) => (
              <span key={k}>
                {`  "${k}": `}
                <span data-row-field={k} className="rounded-sm" style={real ? undefined : { color: MUTED }}>{JSON.stringify(v).replace(/,"/g, ', "').replace(/},{/g, '}, {').replace(/":/g, '": ')}</span>
                {i < row.length - 1 ? ',\n' : '\n'}
              </span>
            ))}
            {'}'}
          </span>
        </Block>
      </Sheet>
    ),
    4: (
      <Sheet step={4} side={side} onClose={close(4)}>
        <div data-reading className="flex flex-col gap-s2 text-lead leading-normal">
          <p><span className="font-bold">BB per 100</span> is big blinds won per 100 hands.</p>
          <p>The band is its 95% confidence interval.</p>
          <p>It narrows as a model plays more hands.</p>
          <p style={{ color: MUTED }}>Below 500 hands, BB per 100 is mostly noise.</p>
        </div>
      </Sheet>
    ),
  };

  const stepButton = (st: typeof STEPS[number]) => {
    const on = view === st.n;
    return (
      <button type="button" data-step={st.n} aria-pressed={pinned === st.n} aria-current={on ? 'step' : undefined} onClick={() => setPinned(pinned === st.n ? null : st.n)}
        className={`relative flex items-center gap-s4 w-full h-full rounded-xl px-s3 text-left motion-safe:transition-colors ${on ? '' : 'hover:bg-[rgba(55,53,47,0.04)]'}`}
        style={on ? { background: 'rgba(35, 131, 226, 0.07)' } : undefined}>
        <span aria-hidden className="relative z-10 grid place-items-center size-8 shrink-0 rounded-full text-body font-bold tabular-nums motion-safe:transition-colors"
          style={on ? { background: BLUE, color: 'white' } : { background: 'var(--page)', boxShadow: `inset 0 0 0 1.5px ${RULE}`, color: MUTED }}>
          {st.n}
        </span>
        <span data-copy className={`text-title leading-7 font-bold motion-safe:transition-opacity ${on ? '' : 'opacity-55'}`}>{st.title}</span>
      </button>
    );
  };
  const fade = (on: boolean) => `motion-safe:transition-[opacity,visibility] motion-safe:duration-(--fade-ms) ${on ? '' : 'opacity-0 invisible'}`;
  const picture = stepInfo(view).picture;

  return (
    <article data-about data-step-focus={view} data-step-live={live} data-acting={actor} data-reply-seat={r} data-detail-open={detail ?? undefined}
      className="flex flex-col text-lead leading-normal w-full max-w-[calc(var(--col-w,1328px)/var(--k,1))] mx-auto md:h-(--about-h)"
      style={{ color: TEXT, '--fade-ms': `${FADE_MS}ms`, '--about-h': `calc(100svh / var(--k, 1) - ${room}px)`, '--about-fw': `calc((var(--about-h) - ${HEAD + GAP + CUE + 2 * PAD + STATUS + CAPTION}px) * ${TABLE.w / TABLE.h} + ${2 * PAD}px)` } as React.CSSProperties}>
      <header data-intro className="flex items-center justify-between gap-x-s6 gap-y-s2 flex-wrap shrink-0 md:h-8">
        <div className="flex items-baseline gap-x-s3 gap-y-s1 flex-wrap min-w-0">
          <H className="text-title leading-8 font-bold whitespace-nowrap">About No-LLMit</H>
          <p data-tagline className="text-lead whitespace-nowrap" style={{ color: MUTED }}>{TAGLINE}</p>
        </div>
        <Sponsor />
      </header>
      <div data-regions className="mt-s6 flex flex-col gap-s6 md:grid md:grid-cols-[minmax(400px,1fr)_minmax(0,var(--about-fw))] md:gap-x-s8 md:flex-1 md:min-h-0">
        <section aria-labelledby="about-how" data-item="how" data-region="steps" className="flex flex-col min-h-0 min-w-0">
          <div className="flex items-center justify-between gap-s4 h-8 shrink-0">
            <h3 id="about-how" className={LABEL} style={{ color: MUTED }}>How it works</h3>
            <FollowLive pinned={pinned !== null} onFollow={() => setPinned(null)} />
          </div>
          <ol className="relative flex-1 min-h-0 flex flex-col mt-s3 max-md:gap-s2">
            <span aria-hidden className="absolute left-[calc(var(--spacing-s3)+15px)] top-[12.5%] bottom-[12.5%] w-0.5 rounded-full max-md:hidden" style={{ background: RULE }} />
            {STEPS.map(st => <li key={st.n} className="md:flex-1 md:min-h-0 max-md:h-16">{stepButton(st)}</li>)}
          </ol>
          <p data-loop className="flex items-center gap-s4 px-s3 mt-s3 h-8 shrink-0 text-body" style={{ color: MUTED }}>
            <span className="grid place-items-center size-8 shrink-0"><ArrowsClockwise size={18} weight="bold" aria-hidden /></span>
            Then it repeats for the next decision.
          </p>
        </section>
        <div data-region="frame" data-frame data-subject={picture} data-view={view}
          ref={frame} className="relative min-h-0 min-w-0 rounded-xl bg-white md:h-full max-md:min-h-[560px] max-md:flex max-md:flex-col"
          style={{ boxShadow: CARD_SHADOW }}>
          <div data-picture="table" aria-hidden={!onTable} inert={!onTable || undefined}
            className={`p-s4 md:absolute md:inset-0 ${fade(onTable)}`}
            onPointerOver={e => fromTable(e.target as Element)} onPointerLeave={e => { if (e.pointerType !== 'touch') setHotAt(null); }}>
            {tableKept && <LiveTable fill marks={onTable ? marks : []} dim={onTable && hot !== null} spot={onTable && hot === null ? spot : NO_SPOT} status={<StatusLine />} />}
          </div>
          <div data-picture="dataset" data-subject-panel="dataset" aria-hidden={view !== 3} inert={view !== 3 || undefined} className={`absolute inset-0 p-s4 overflow-hidden ${fade(view === 3)}`}>
            <DatasetView log={log} lit={litKey} hands={stats?.scope.hands ?? null} />
          </div>
          <div data-picture="stats" data-subject-panel="stats" aria-hidden={view !== 4} inert={view !== 4 || undefined} className={`absolute inset-0 p-s4 overflow-hidden ${fade(view === 4)}`}>
            <StatsView acting={acting} onStats={toStats} />
          </div>
          <div className="z-40 md:absolute md:top-s4 md:right-s4 max-md:relative max-md:order-first max-md:flex max-md:justify-end max-md:px-s4 max-md:pt-s4">
            <DetailAction key={view} step={view} open={detail === view} onToggle={() => send({ kind: 'toggle', step: view })} ref={el => { actions.current[view] = el; }} />
          </div>
          <AnimatePresence>
            {detail !== null && <div key={detail} className="contents">{sheets[detail]}</div>}
          </AnimatePresence>
        </div>
      </div>
      <div data-about-cue className="shrink-0 flex justify-center mt-s6 max-md:hidden">
        <button type="button" onClick={() => pageTo(GOOD_TO_KNOW)} data-pill data-good-next className={`${NEXT_BUTTON} ${PILL_MIN}`} style={NEXT_STYLE}>
          Good to know <ArrowDown size={16} weight="bold" aria-hidden />
        </button>
      </div>
    </article>
  );
}
