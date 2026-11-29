'use client';

import { ArrowUpRight, ArrowsClockwise, Heart } from '@phosphor-icons/react';
import { motion } from 'motion/react';
import { useRouter } from 'next/navigation';
import { useLayoutEffect, useRef, useState } from 'react';
import LLMLogo from '@/components/LLMLogo';
import PlaySoonButton from '@/components/PlaySoonButton';
import StatsButton from '@/components/StatsButton';
import { CARD_SHADOW, OPEN_STATS, pageTo } from '@/components/Section';
import { BLUE, MUTED, TEXT, netColor, signed } from '@/lib/stats';
import { familyColor } from '@/lib/families';
import { EXAMPLE_REPLY, EXAMPLE_USER_PROMPT, SYSTEM_PROMPT } from '@/lib/systemPrompt';
import { CAVEATS, DATASET_DATE, HANDS_A_DAY, LABEL, Label, Out, RULE, SPONSORS, Waitlist } from '@/components/about/content';
import { LiveTable, useLive, type Mark } from '@/components/about/live';
import { NO_TURNS, aboutTurns, datasetRow, exampleDecision, promptShown, replySegs, replyShown, type AboutDecision, type ReplyPart } from '@/lib/aboutTurn';
import {
  EMPTY_LOG, SECTION_LABEL, actionWord, amountText, bandRange, chartModels, logDecisions, newestOn, promptSections, rateBand, ticks,
  type BandPoint, type PromptSection,
} from '@/lib/aboutData';
import type { DisplayState } from '@/lib/stream';

type Step = 1 | 2 | 3 | 4 | 5;
type More = 'caveats' | 'hours' | 'next';

const STEPS: { n: Step; title: string }[] = [
  { n: 1, title: 'A Go engine manages the game state.' },
  { n: 2, title: 'Every model gets the same two prompts.' },
  { n: 3, title: 'It sends back one standard reply.' },
  { n: 4, title: 'Every hand is recorded in a dataset.' },
  { n: 5, title: 'The stats are computed from every recorded hand.' },
];
const MORE: { id: More; label: string }[] = [{ id: 'caveats', label: 'Caveats' }, { id: 'hours', label: 'Hours' }, { id: 'next', label: 'What’s next' }];

const EXAMPLE = exampleDecision(EXAMPLE_USER_PROMPT, EXAMPLE_REPLY);
const HEAD = 36, STATUS = 28, CAPTION = 88, TABLE_H = 513, MORE_ROOM = 12 + 32 + 8 + 132;
const LIT_TEXT = { background: 'rgba(35, 131, 226, 0.18)', color: TEXT } as const;
const QUIET_TEXT = { background: 'rgba(35, 131, 226, 0.05)' } as const;
const BOX = { background: 'rgba(55, 53, 47, 0.04)', color: TEXT } as const;

function liveStep(d: DisplayState | null): Step {
  if (!d) return 1;
  return d.phase === 'thinking' ? 2 : 3;
}

const tight = (sel: string, part?: string, faint = false): Mark => ({ n: '', sel, all: true, look: 'tight', part, faint });
const NAMES = '[data-seat] [data-seat-top] [data-lod-text] > :first-child';
const LOGOS = '[data-seat] [data-lod-logo]';
const STACKS = '[data-seat] [data-seat-top] [data-lod-text] > :nth-child(2)';
const BETS = '[data-bet]';
const BOARD = '[data-felt-cards] [role=img]';
const POT = '[data-lod-pot]';
const seat = (i: number) => `[data-seat="${i}"]`;

type StatePart = 'pot' | 'bets' | 'cards' | 'stacks' | 'positions';
const STATE_PARTS: { id: StatePart; label: string; says: string }[] = [
  { id: 'pot', label: 'Pot', says: 'Every chip bet so far this hand.' },
  { id: 'bets', label: 'Bets', says: 'What each seat has put in on this street.' },
  { id: 'cards', label: 'Cards', says: 'The board and every seat’s hole cards.' },
  { id: 'stacks', label: 'Stacks', says: 'The chips each seat has behind.' },
  { id: 'positions', label: 'Positions', says: 'Each seat’s place from the button.' },
];
function stateMarks(p: StatePart, faint: boolean): Mark[] {
  switch (p) {
    case 'pot': return [tight(POT, p, faint)];
    case 'bets': return [tight(BETS, p, faint)];
    case 'cards': return [tight(BOARD, p, faint), tight('[data-seat] [data-hole]', p, faint)];
    case 'stacks': return [tight(STACKS, p, faint)];
    case 'positions': return [tight('[data-seat] [data-position]', p, faint)];
  }
}
const allStateMarks = (hot: StatePart | null) => STATE_PARTS.flatMap(p => stateMarks(p.id, hot !== null && hot !== p.id));
function statePartAt(t: Element): StatePart | null {
  if (t.closest('[data-bet]')) return 'bets';
  if (t.closest('[data-lod-pot]')) return 'pot';
  if (t.closest('[data-felt-cards], [data-hole]')) return 'cards';
  if (t.closest('[data-position]')) return 'positions';
  if (t.closest('[data-seat-chips], [data-seat-top] [data-chips]')) return 'stacks';
  return null;
}

type PromptHot = 'system' | PromptSection;
function promptMarks(k: PromptHot, a: number): Mark[] {
  const me = a >= 0 ? seat(a) : null;
  switch (k) {
    case 'system': return [tight(NAMES, 'name'), tight(LOGOS, 'logo')];
    case 'blinds': return [tight('[data-blinds]', 'blinds')];
    case 'stacks': return [tight(STACKS, 'stacks')];
    case 'you': return me ? [tight(`${me} [data-lod-logo]`, 'you'), tight(`${me} [data-seat-top] [data-lod-text] > :first-child`, 'you'), tight(`${me} [data-position]`, 'you'), tight(`${me} [data-hole]`, 'you')] : [];
    case 'action': return [tight('[data-seat] [data-action]', 'action'), tight(BOARD, 'action'), tight(POT, 'action')];
    case 'legal': return [tight(BETS, 'legal'), ...(me ? [tight(`${me} [data-seat-top] [data-lod-text] > :nth-child(2)`, 'legal')] : [])];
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
  const act = r >= 0 ? [tight(`${seat(r)} [data-action] || ${seat(r)} [data-bubble]`, 'action')] : [];
  const reason = tight('[data-lcp="caption-reason"]', 'reason');
  if (k === 'reason') return [reason];
  if (k) return act;
  return [...act, reason];
}

const hover = (k: string, onHot: (k: string | null, on: boolean) => void) => ({
  onPointerEnter: () => onHot(k, true),
  onPointerLeave: (e: React.PointerEvent) => { if (e.pointerType !== 'touch') onHot(k, false); },
});

function useOverflows<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [over, setOver] = useState(false);
  useLayoutEffect(() => {
    const e = ref.current;
    if (!e) return;
    const check = () => setOver(e.scrollHeight > e.clientHeight + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(e);
    if (e.firstElementChild) ro.observe(e.firstElementChild);
    return () => ro.disconnect();
  });
  return [ref, over] as const;
}

function Block({ id, title, note, lit, onHot, children, className = '', pre = true }: { id: string; title: string; note?: string; lit: boolean; onHot?: (on: boolean) => void; children: React.ReactNode; className?: string; pre?: boolean }) {
  const [box, over] = useOverflows<HTMLDivElement>();
  return (
    <section
      data-prompt={id}
      data-lit={lit || undefined}
      aria-labelledby={`about-${id}`}
      onPointerEnter={onHot && (() => onHot(true))}
      onPointerLeave={onHot && (e => { if (e.pointerType !== 'touch') onHot(false); })}
      className={`flex flex-col gap-s1 min-h-0 min-w-0 ${className}`}
    >
      <h3 id={`about-${id}`} data-prompt-title className={`${LABEL} flex items-baseline gap-s2 whitespace-nowrap motion-safe:transition-colors`} style={{ color: lit ? BLUE : MUTED }}>
        <span className="truncate">{title}</span>
        {note && <span className="normal-case tracking-normal font-normal truncate">{note}</span>}
        {over && <span data-scrolls className="ml-auto normal-case tracking-normal font-normal">scrolls</span>}
      </h3>
      <div
        ref={box}
        data-prompt-text
        tabIndex={over ? 0 : undefined}
        className={`min-h-0 flex-1 overflow-auto px-s3 py-s2 rounded-r text-body leading-normal break-words outline-none border-l-2 motion-safe:transition-colors focus-visible:[outline:2px_solid_rgb(35,131,226)] ${pre ? 'whitespace-pre-wrap' : ''}`}
        style={{ ...BOX, borderColor: lit ? BLUE : 'transparent' }}
      >
        <div>{children}</div>
      </div>
    </section>
  );
}

function Part({ k, lit, attr, onHot, children }: { k: string; lit: boolean; attr: string; onHot: (k: string | null, on: boolean) => void; children: React.ReactNode }) {
  return (
    <span {...{ [attr]: k }} data-lit={lit || undefined} {...hover(k, onHot)} onClick={() => onHot(k, true)}
      className="rounded-sm cursor-default motion-safe:transition-[background-color] [box-decoration-break:clone]" style={lit ? LIT_TEXT : QUIET_TEXT}>
      {children}
    </span>
  );
}

function CaveatsBody() {
  return (
    <ul className="flex flex-col gap-s2">
      {CAVEATS.map(([h, l]) => (
        <li key={h} className="flex flex-col">
          <span className="font-bold">{h}</span>
          <span style={{ color: MUTED }}>{l}</span>
        </li>
      ))}
    </ul>
  );
}
function HoursBody() {
  return (
    <div className="flex flex-col">
      <p className="font-bold tabular-nums">9am to 9pm ET, every day.</p>
      <p>About {HANDS_A_DAY} hands a day.</p>
      <p style={{ color: MUTED }}>Every decision is a paid model call, so donations keep the models seated.</p>
    </div>
  );
}
function NextBody() {
  return (
    <div className="flex flex-col gap-s2">
      <div className="flex"><PlaySoonButton /></div>
      <div className="flex flex-col">
        <p className="font-bold">An open-source dataset by {DATASET_DATE}.</p>
        <p style={{ color: MUTED }}>LLMs are terrible at poker today, and we think there&apos;s a huge unlock in changing that.</p>
      </div>
      <p style={{ color: MUTED }}>
        <Out href="https://github.com/RizzwareEngineer/No-LLMit">Open source on GitHub</Out>
        {' · '}
        <Out href="https://github.com/RizzwareEngineer">@RizzwareEngineer</Out>
      </p>
    </div>
  );
}

function Sponsor() {
  return (
    <a href={SPONSORS} target="_blank" rel="noopener noreferrer" data-sponsor
      className="shrink-0 flex items-center gap-s2 rounded-full px-s4 h-9 text-body font-medium text-white shadow-sm hover:brightness-110 transition-[filter] whitespace-nowrap"
      style={{ background: BLUE }}>
      <Heart size={15} weight="fill" aria-hidden />
      Keep the table running
      <ArrowUpRight size={13} weight="bold" aria-hidden />
    </a>
  );
}

function StatusLine() {
  const { gameState: gs } = useLive();
  return (
    <div data-status-row className={`mb-s2 flex items-center gap-s2 h-5 text-body tabular-nums whitespace-nowrap ${gs ? '' : 'invisible'}`} style={{ color: MUTED }}>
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

const COLS = [
  { k: 'hand_number', label: 'Hand', w: 'w-[64px]' },
  { k: 'table_key', label: 'Table', w: 'w-[96px]' },
  { k: 'street', label: 'Street', w: 'w-[64px]' },
  { k: 'player', label: 'Model', w: 'w-[124px]' },
  { k: 'applied.type', label: 'Action', w: 'w-[52px]' },
  { k: 'applied.amount', label: 'Amount', w: 'w-[60px]' },
  { k: 'parsed.reason', label: 'Reason', w: '' },
] as const;

function DatasetView({ log, fresh, hands }: { log: ReturnType<typeof useDataLog>; fresh: string | null; hands: number | null }) {
  return (
    <div data-dataset className="h-full flex flex-col gap-s3 min-h-0">
      <div className="flex items-baseline justify-between gap-s4">
        <h3 id="about-dataset" className={LABEL} style={{ color: MUTED }}>The dataset, one row a decision</h3>
        <span data-dataset-count className="text-body tabular-nums whitespace-nowrap" style={{ color: MUTED }}>
          {hands !== null ? `${hands.toLocaleString('en-US')} hands recorded` : 'Hands recorded arrive with the stats.'}
        </span>
      </div>
      <div className="min-h-0 overflow-hidden rounded-lg bg-white" style={{ boxShadow: CARD_SHADOW }}>
        <table aria-labelledby="about-dataset" className="w-full table-fixed text-small tabular-nums">
          <thead>
            <tr className="h-8 text-left" style={{ color: MUTED, boxShadow: `inset 0 -1px 0 ${RULE}` }}>
              {COLS.map(c => <th key={c.k} scope="col" title={c.k} className={`${c.w} px-s2 font-medium whitespace-nowrap ${c.label === 'Amount' ? 'text-right' : ''}`}>{c.label}</th>)}
            </tr>
          </thead>
          <tbody>
              {log.rows.map(r => {
                const isNew = r.key === fresh;
                return (
                  <motion.tr key={r.key} data-dataset-row={r.key} data-new={isNew || undefined}
                    initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
                    className="h-8" style={{ boxShadow: `inset 0 -1px 0 ${RULE}`, ...(isNew ? { background: 'rgba(35, 131, 226, 0.08)' } : null) }}>
                    <td className="px-s2 whitespace-nowrap">
                      <span className="inline-flex items-center gap-s1">
                        {r.hand}
                        {isNew && <span data-new-badge className="rounded-full px-s1 text-fine font-semibold text-white" style={{ background: BLUE }}>new</span>}
                      </span>
                    </td>
                    <td className="px-s2 truncate" style={{ color: MUTED }}>{r.table}</td>
                    <td className="px-s2 truncate capitalize">{r.street}</td>
                    <td className="px-s2"><span className="flex items-center gap-s1 min-w-0"><LLMLogo model={r.model} size={14} /><span translate="no" className="truncate font-medium">{r.model}</span></span></td>
                    <td className="px-s2 truncate">{actionWord(r.action)}</td>
                    <td className="px-s2 text-right">{amountText(r)}</td>
                    <td className="px-s2 truncate" title={r.reason} style={{ color: MUTED }}>{r.reason}</td>
                  </motion.tr>
                );
              })}
          </tbody>
        </table>
        {!log.rows.length && <p className="px-s2 py-s3 text-body" style={{ color: MUTED }}>No decisions yet; each one arrives here as a model acts.</p>}
      </div>
      <Waitlist label="Join the dataset waitlist" id="about-dataset-waitlist" />
    </div>
  );
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const e = ref.current;
    if (!e) return;
    const ro = new ResizeObserver(() => setW(e.clientWidth));
    ro.observe(e);
    setW(e.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

const CHART_H = 168, PAD = { r: 8, t: 8, b: 22 };
function BandChart({ series }: { series: { name: string; color: string; pts: BandPoint[] }[] }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const nMax = Math.max(1, ...series.flatMap(s => s.pts.map(p => p.n)));
  const nMin = Math.min(nMax, ...series.map(s => s.pts[0]?.n ?? nMax));
  const [lo, hi] = bandRange(series.map(s => s.pts));
  const ys = ticks(lo, hi, 4);
  const left = 10 + 7 * Math.max(...ys.map(t => signed(t, 0).length));
  const iw = Math.max(1, w - left - PAD.r), ih = CHART_H - PAD.t - PAD.b;
  const x = (n: number) => left + (nMax === nMin ? iw : ((n - nMin) / (nMax - nMin)) * iw);
  const y = (v: number) => PAD.t + (1 - (v - lo) / (hi - lo)) * ih;
  const line = (pts: BandPoint[], f: (p: BandPoint) => number) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.n).toFixed(1)},${y(f(p)).toFixed(1)}`).join('');
  const area = (pts: BandPoint[]) => `${line(pts, p => p.hi)}${[...pts].reverse().map(p => `L${x(p.n).toFixed(1)},${y(p.lo).toFixed(1)}`).join('')}Z`;
  const xs = [nMin, Math.round((nMin + nMax) / 2), nMax];
  return (
    <div ref={ref} data-band-chart className="w-full" style={{ height: CHART_H }}>
      {w > 0 && (
        <svg width={w} height={CHART_H} role="img" aria-label="Running bb/100 with its 95% confidence band, by hands played" className="block overflow-visible">
          {ys.map(t => (
            <g key={t}>
              <line x1={left} x2={w - PAD.r} y1={y(t)} y2={y(t)} stroke={t === 0 ? 'rgba(55, 53, 47, 0.4)' : 'rgba(55, 53, 47, 0.12)'} strokeWidth={1} />
              <text x={left - 6} y={y(t)} dy="0.32em" textAnchor="end" fontSize="var(--text-small)" fill={MUTED} className="tabular-nums">{signed(t, 0)}</text>
            </g>
          ))}
          {xs.map((n, i) => (
            <text key={i} x={x(n)} y={CHART_H - 6} textAnchor={i === 0 ? 'start' : i === 2 ? 'end' : 'middle'} fontSize="var(--text-small)" fill={MUTED} className="tabular-nums">
              {n.toLocaleString('en-US')}{i === 2 ? ' hands' : ''}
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
    <div data-stats-view className="h-full flex flex-col gap-s3 min-h-0">
      <h3 className={LABEL} style={{ color: MUTED }}>bb/100 and its 95% interval</h3>
      <div className="rounded-lg bg-white p-s3 flex flex-col gap-s2" style={{ boxShadow: CARD_SHADOW }}>
        {series.length ? <BandChart series={series} /> : <div className="grid place-items-center text-body" style={{ height: CHART_H, color: MUTED }}>The stats arrive with the stream.</div>}
        <ul className="flex flex-col">
          {picked.map((m, i) => (
            <li key={m.name} data-band-model={m.name} className="flex items-center gap-s2 h-7 text-body tabular-nums">
              <span aria-hidden className="w-3 h-0.5 rounded-full shrink-0" style={{ background: series[i].color }} />
              <LLMLogo model={m.name} size={16} />
              <span translate="no" className="font-bold truncate">{m.name}</span>
              <span style={{ color: MUTED }}>{i === 0 ? 'leads' : 'acting'}</span>
              <span className="ml-auto font-bold" style={{ color: netColor(m.bb100) }}>{signed(m.bb100, 1)}</span>
              <span style={{ color: MUTED }}>{m.bb100_ci ? `${signed(m.bb100_ci[0], 0)} to ${signed(m.bb100_ci[1], 0)}` : ''}</span>
              <span className="w-24 text-right" style={{ color: MUTED }}>{m.hands.toLocaleString('en-US')} hands</span>
            </li>
          ))}
        </ul>
        <p className="text-body" style={{ color: MUTED }}>More hands, narrower band.</p>
      </div>
      <dl className="grid grid-cols-3 gap-s4">
        {figures.map(([k, v]) => (
          <div key={k} className="flex flex-col">
            <dt className="text-body" style={{ color: MUTED }}>{k}</dt>
            <dd className="text-title leading-8 font-bold tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="flex"><StatsButton up onClick={onStats} data-about-stats /></div>
    </div>
  );
}

export default function About({ heading = 'h2', room = 76 }: { heading?: 'h1' | 'h2'; room?: number }) {
  const router = useRouter();
  const g = useLive();
  const { actor, gameState, stats, tableKey } = g;
  const live = liveStep(g.displayState);
  const [pinned, setPinned] = useState<Step | null>(null);
  const view: Step = pinned ?? live;
  const [more, setMore] = useState<More | null>(null);
  const { asked, answered } = useTurns();
  const log = useDataLog();
  const r = answered.real ? answered.seat : actor;
  const a = asked.real ? asked.seat : actor;
  const [hotAt, setHotAt] = useState<{ view: Step; k: string } | null>(null);
  const hot = hotAt?.view === view ? hotAt.k : null;
  const onHot = (k: string | null, on: boolean) => setHotAt(h => (on && k ? { view, k } : h?.k === k ? null : h));
  const acting = answered.real ? answered.player : gameState?.players[actor]?.name ?? null;
  const onTable = view <= 3;

  const marks: Mark[] =
    view === 1 ? allStateMarks(hot as StatePart | null)
    : view === 2 ? promptMarks((hot ?? 'system') as PromptHot, a)
    : view === 3 ? replyMarks(hot as ReplyPart | null, r)
    : [];
  const fromTable = (t: Element) => {
    const k = view === 1 ? statePartAt(t)
      : view === 2 ? promptPartAt(t, a)
      : view === 3 ? (t.closest('[data-caption]') ? 'reason' : r >= 0 && t.closest(`${seat(r)} [data-action]`) ? 'action' : null)
      : null;
    setHotAt(k ? { view, k } : null);
  };
  const toStats = () => {
    if (heading === 'h2') { pageTo('stats'); return; }
    try { sessionStorage.setItem(OPEN_STATS, '1'); } catch {}
    router.push('/');
  };

  const row = datasetRow(answered);
  const H = heading === 'h1' ? 'h1' : 'h2';
  const sections = promptSections(asked.prompt);

  const panels: Record<Step, React.ReactNode> = {
    1: (
      <div className="flex flex-col gap-s1">
        <h3 id="about-p1" className={LABEL} style={{ color: MUTED }}>The game state</h3>
        <ul aria-labelledby="about-p1" className="flex flex-col">
          {STATE_PARTS.map(p => (
            <li key={p.id}>
              <button type="button" data-state-part={p.id} data-lit={hot === p.id || undefined} {...hover(p.id, onHot)}
                onFocus={() => onHot(p.id, true)} onBlur={() => onHot(p.id, false)} onClick={() => onHot(p.id, true)}
                className="w-full flex items-baseline gap-s3 h-8 px-s2 -mx-s2 rounded text-left motion-safe:transition-[background-color]"
                style={hot === p.id ? LIT_TEXT : undefined}>
                <span className="w-20 shrink-0 font-bold">{p.label}</span>
                <span className="text-body truncate" style={{ color: MUTED }}>{p.says}</span>
              </button>
            </li>
          ))}
        </ul>
        <Label>Point at a part to find it on the table.</Label>
      </div>
    ),
    2: (
      <div className="flex flex-col gap-s3 h-full min-h-0">
        <Block id="system" title="System prompt" lit={!hot || hot === 'system'} onHot={on => onHot('system', on)} className="flex-[2]">
          {SYSTEM_PROMPT}
        </Block>
        <Block id="user" title="User prompt" note={asked.real ? `sent to ${asked.player}` : 'an example'} lit={!!hot && hot !== 'system'} className="flex-[3]" pre={false}>
          <div className="flex flex-col gap-s3">
            {sections.map((s, i) => (
              <section key={i} data-prompt-section={s.id} data-lit={hot === s.id || undefined} {...hover(s.id, onHot)} onClick={() => onHot(s.id, true)}
                className="flex flex-col gap-s1 rounded -mx-s1 px-s1 motion-safe:transition-[background-color]" style={hot === s.id ? LIT_TEXT : undefined}>
                <h4 className="text-small font-medium uppercase tracking-wider" style={{ color: hot === s.id ? BLUE : MUTED }}>{SECTION_LABEL[s.id]}</h4>
                <p className="whitespace-pre-wrap">{s.text}</p>
              </section>
            ))}
          </div>
        </Block>
      </div>
    ),
    3: (
      <Block id="reply" title="The reply" note={answered.real ? `from ${answered.player}` : 'an example'} lit className="max-h-full">
        {replySegs(answered.reply ?? '').map((line, i) => (
          <span key={i}>
            {i > 0 && '\n'}
            {line.map((s, j) => (s.part ? <Part key={j} k={s.part} attr="data-reply-part" lit={!hot || hot === s.part} onHot={onHot}>{s.text}</Part> : <span key={j}>{s.text}</span>))}
          </span>
        ))}
      </Block>
    ),
    4: (
      <Block id="row" title="Its row in the dataset" note={answered.real ? `hand #${answered.hand}, decision ${answered.turn}` : 'an example'} lit={false} className="max-h-full">
        <span data-dataset-json className="block">
          {'{\n'}
          {row.map(([k, v, real], i) => (
            <span key={k}>
              {`  "${k}": `}
              <span data-row-field={k} className="rounded-sm" style={real ? undefined : { color: MUTED }}>{JSON.stringify(v).replace(/,"/g, ', "').replace(/":/g, '": ')}</span>
              {i < row.length - 1 ? ',\n' : '\n'}
            </span>
          ))}
          {'}'}
        </span>
      </Block>
    ),
    5: (
      <div className="flex flex-col gap-s2">
        <h3 className={LABEL} style={{ color: MUTED }}>Reading the stats</h3>
        <p><span className="font-bold">bb/100</span> is big blinds won per 100 hands.</p>
        <p>The band is its 95% confidence interval.</p>
        <p>It narrows as a model plays more hands.</p>
        <Label>Below 500 hands, bb/100 is mostly noise.</Label>
      </div>
    ),
  };

  const stepButton = (st: typeof STEPS[number]) => {
    const on = view === st.n;
    return (
      <button type="button" data-step={st.n} aria-pressed={pinned === st.n} onClick={() => setPinned(pinned === st.n ? null : st.n)}
        className="flex items-center gap-s3 rounded text-left hover:bg-[rgba(55,53,47,0.04)] w-full h-7 px-s1 -mx-s1">
        <span aria-hidden className="grid place-items-center size-6 shrink-0 rounded-full text-body font-bold tabular-nums motion-safe:transition-colors"
          style={on ? { background: BLUE, color: 'white' } : { boxShadow: `inset 0 0 0 1.5px ${RULE}`, color: MUTED }}>
          {st.n}
        </span>
        <span data-copy className={`font-bold whitespace-nowrap ${on ? '' : 'opacity-70'}`}>{st.title}</span>
      </button>
    );
  };
  const fade = (on: boolean) => `motion-safe:transition-[opacity,visibility] motion-safe:duration-200 ${on ? '' : 'opacity-0 invisible'}`;

  return (
    <article data-about data-step-focus={view} data-step-live={live} data-acting={actor} data-reply-seat={r} data-more-open={more ?? undefined}
      className="flex flex-col gap-s4 text-lead leading-normal w-full max-w-[1264px] mx-auto md:h-(--about-h)"
      style={{ color: TEXT, '--about-h': `calc(100svh / var(--k, 1) - ${room}px)`, '--about-tw': `min(620px, calc((var(--about-h) - ${HEAD + 16 + STATUS + CAPTION + MORE_ROOM}px) * 1000 / ${TABLE_H}))` } as React.CSSProperties}>
      <header className="flex items-center justify-between gap-x-s6 gap-y-s2 flex-wrap">
        <div className="flex items-baseline gap-x-s3 gap-y-s1 flex-wrap min-w-0">
          <H className="text-title leading-8 font-bold">About No-LLMit</H>
          <p data-tagline className="text-lead" style={{ color: MUTED }}>A poker pseudo-benchmark for LLMs.</p>
        </div>
        <Sponsor />
      </header>
      <div className="flex flex-col gap-s6 md:grid md:grid-cols-[minmax(0,1fr)_var(--about-tw)] md:gap-x-s8 md:flex-1 md:min-h-0">
        <section aria-labelledby="about-how" data-item="how" className="flex flex-col gap-s3 min-h-0 min-w-0 max-md:order-2">
          <div className="flex items-baseline justify-between gap-s4">
            <h3 id="about-how" className={LABEL} style={{ color: MUTED }}>How it works</h3>
            <FollowLive pinned={pinned !== null} onFollow={() => setPinned(null)} />
          </div>
          <ol className="relative flex flex-col pl-s6">
            <span aria-hidden className="absolute left-1 top-[14px] bottom-[14px] w-3.5 rounded-l-md border-y-[1.5px] border-l-[1.5px]" style={{ borderColor: 'rgba(55, 53, 47, 0.32)' }} />
            {STEPS.map(st => <li key={st.n}>{stepButton(st)}</li>)}
          </ol>
          <p className="flex items-center gap-s3 pl-s6 text-body -mt-s1" style={{ color: MUTED }}>
            <ArrowsClockwise size={16} weight="bold" aria-hidden className="mx-s1 shrink-0" />
            Then it repeats for the next decision.
          </p>
          <div data-step-box data-view={view} className="relative min-h-0 min-w-0 flex-1 max-md:min-h-[520px]">
            {(Object.keys(panels) as string[]).map(id => {
              const v = +id as Step, on = v === view;
              return (
                <section key={id} data-step-panel={id} aria-label={`Step ${v}`} aria-hidden={!on} inert={!on || undefined}
                  className={`absolute inset-0 overflow-hidden flex flex-col ${fade(on)}`}>
                  {panels[v]}
                </section>
              );
            })}
          </div>
        </section>
        <div data-about-right className="flex flex-col min-h-0 min-w-0 max-md:order-1">
          <div data-subject={onTable ? 'table' : view === 4 ? 'dataset' : 'stats'} className="relative shrink-0">
            <div className={fade(onTable)} aria-hidden={!onTable} inert={!onTable || undefined}
              onPointerOver={e => fromTable(e.target as Element)} onPointerLeave={e => { if (e.pointerType !== 'touch') setHotAt(null); }}>
              <LiveTable marks={onTable ? marks : []} status={<StatusLine />} />
            </div>
            <div data-subject-panel="dataset" aria-hidden={view !== 4} inert={view !== 4 || undefined} className={`absolute inset-0 ${fade(view === 4)}`}>
              <DatasetView log={log} fresh={newestOn(log, tableKey)} hands={stats?.scope.hands ?? null} />
            </div>
            <div data-subject-panel="stats" aria-hidden={view !== 5} inert={view !== 5 || undefined} className={`absolute inset-0 ${fade(view === 5)}`}>
              <StatsView acting={acting} onStats={toStats} />
            </div>
          </div>
          <div role="group" aria-label="More about No-LLMit" data-more className="mt-s3 flex items-center gap-s2 shrink-0">
            {MORE.map(m => {
              const on = more === m.id;
              return (
                <button key={m.id} type="button" data-more-item={m.id} aria-expanded={on} aria-controls="about-more" onClick={() => setMore(on ? null : m.id)}
                  className="flex items-center rounded-full border h-8 px-s3 text-body font-semibold whitespace-nowrap shadow-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[rgb(31,111,196)]"
                  style={on ? { color: BLUE, borderColor: BLUE, background: 'rgba(35, 131, 226, 0.08)' } : { color: TEXT, borderColor: 'rgba(55, 53, 47, 0.2)', background: 'white' }}>
                  {m.label}
                </button>
              );
            })}
          </div>
          <div id="about-more" data-more-text={more ?? undefined} className="mt-s2 min-h-0 flex-1 overflow-auto text-body leading-normal">
            {more === 'caveats' && <CaveatsBody />}
            {more === 'hours' && <HoursBody />}
            {more === 'next' && <NextBody />}
          </div>
        </div>
      </div>
    </article>
  );
}
