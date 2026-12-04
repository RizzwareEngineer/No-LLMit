'use client';

import { ArrowRight, Eye, X } from '@phosphor-icons/react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import LLMLogo from '@/components/LLMLogo';
import StatsButton from '@/components/StatsButton';
import { PILL } from '@/lib/controls';
import PlaySoonButton from '@/components/PlaySoonButton';
import DonateButton from '@/components/DonateButton';
import { pageTo } from '@/components/Section';
import { Caps, Tabs } from '@/components/ui';
import { BLUE, MUTED, TEXT, ciTitle, netColor, signed, type ModelStats } from '@/lib/stats';
import { familyColor } from '@/lib/families';
import { DONATION } from '@/lib/copy';
import { EXAMPLE_REPLY, EXAMPLE_USER_PROMPT, SYSTEM_PROMPT } from '@/lib/systemPrompt';
import { CAVEATS, DATASET_DATE, Fact, HANDS_A_DAY, LABEL, OwnerLine, RULE, Waitlist } from '@/components/about/content';
import { LiveTable, useLive, type Mark } from '@/components/about/live';
import WhyReplay, { type WhySlot } from '@/components/about/why';
import { SLIDE_MS, TABLE_CHROME, WHY_GROW, slideFrames, slideOf, type Slide } from '@/lib/whyReplay';
import { FULL_ROW_COLUMNS, NO_TURNS, aboutTurns, exampleDecision, exampleRow, promptShown, replySegs, replyShown, rowGroups, type AboutDecision, type ReplyPart } from '@/lib/aboutTurn';
import {
  CARD_RE, DASH, DATA_COLS, EMPTY_LOG, MORE_HINT, RED_SUITS, SECTION_LABEL, cellText, didOf, logDecisions, moreLabel, netText, newestOn, promptSections, rankScale, reasonOf, rowLabel,
  type ColKey, type DataRow, type PromptSection,
} from '@/lib/aboutData';
import { NO_SPOT, everySeat } from '@/lib/aboutSpot';
import { LOOP_START, STEPS, STEP_MS, WAITLIST_STEP, detailAfter, loopAfter, loopRuns, loopShows, sheetSide, stepInfo, type Cover, type DetailEvent, type LoopEvent, type Side, type Step } from '@/lib/aboutSteps';
import { DEFAULT_VIEW, VIEWS, viewAfterKey, waitlistJump, type View } from '@/lib/aboutViews';
import { CONTROL } from '@/lib/controls';
import { SPACE } from '@/lib/spacing';
import { BAR_H } from '@/lib/stageFit';

export const ABOUT_ROOM = BAR_H + SPACE.s4 + SPACE.s3;
const EXAMPLE = exampleDecision(EXAMPLE_USER_PROMPT, EXAMPLE_REPLY);
const EXAMPLE_DATA_ROW = exampleRow(EXAMPLE_USER_PROMPT, EXAMPLE_REPLY);
const HEAD = CONTROL.md.h, GAP = SPACE.s6, KEEP = 2 * SPACE.s4, TABLE = { w: 1000, h: 535 };
const FRAME_CHROME = HEAD + GAP + TABLE_CHROME.above + TABLE_CHROME.below, STEPS_MIN = 400, WHY_EXTRA = CONTROL.md.h + SPACE.s3 + WHY_GROW;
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
const CAPTION_BOX = '[data-caption] || [data-prompt-caption]';
const boxMark: Mark = { n: '', sel: CAPTION_BOX, look: 'spot', part: 'box' };
const replyMarks = (k: ReplyPart | null): Mark[] => (k === 'reason' ? [tight('[data-lcp="caption-reason"]', 'reason', true)] : [boxMark]);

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
      {title && <h4 id={`about-${id}`} className="flex items-baseline gap-s2 caps whitespace-nowrap motion-safe:transition-colors" style={{ color: lit ? BLUE : MUTED }}>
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

function StatusLine() {
  const { gameState: gs } = useLive();
  return (
    <div data-status-row className={`mb-s1 flex items-center gap-s2 h-8 md:pr-[180px] text-body tabular-nums whitespace-nowrap shrink-0 ${gs ? '' : 'invisible'}`} style={{ color: MUTED }}>
      <span className="font-semibold" style={{ color: TEXT }}>Hand {gs?.handNumber ?? 0}</span>
      <span aria-hidden>·</span>
      <span data-blinds>Blinds {gs?.stakes.smallBlind ?? 0}/{gs?.stakes.bigBlind ?? 0}</span>
      <span aria-hidden>·</span>
      <span className="capitalize">{gs?.street ?? ''}</span>
    </div>
  );
}

function useTurns(): { asked: AboutDecision; answered: AboutDecision } {
  const { gameState, displayState, tableKey, turns: kept } = useLive();
  const [turns, setTurns] = useState(NO_TURNS);
  const next = kept ?? aboutTurns(turns, tableKey, gameState, displayState);
  if (!kept && next !== turns) setTurns(next);
  return { asked: promptShown(next, EXAMPLE), answered: replyShown(next, EXAMPLE) };
}

function useDataLog() {
  const { tables, log: kept } = useLive();
  const [log, setLog] = useState(EMPTY_LOG);
  const next = kept ?? logDecisions(log, tables.map(t => ({ key: t.key, gameState: t.gameState, display: t.display, startingStack: t.startingStack })));
  if (!kept && next !== log) setLog(next);
  return next;
}

function useShown(el: React.RefObject<HTMLElement | null>) {
  const [onScreen, setOnScreen] = useState(false);
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const e = el.current;
    const look = () => setVisible(document.visibilityState === 'visible');
    look();
    document.addEventListener('visibilitychange', look);
    const io = e ? new IntersectionObserver(es => setOnScreen(es[es.length - 1].isIntersecting)) : null;
    if (e) io?.observe(e);
    return () => { document.removeEventListener('visibilitychange', look); io?.disconnect(); };
  }, [el]);
  return { onScreen, visible };
}

const COL_W: Record<ColKey | 'more', string> = {
  model: 'w-px', saw: 'w-[42%]', did: 'w-px', why: 'w-[58%]', result: 'w-px', more: 'w-px',
};
const SHRINK: Partial<Record<ColKey, true>> = { saw: true, why: true };
const ROW_H = 40;
const PHONE_ROWS = 9;
const MORE_FADE = 'linear-gradient(to right, black, transparent 92%)';
const FLASH = 'rgba(35, 131, 226, 0.22)';
const LINK = 'inline-flex items-center gap-s1 font-semibold whitespace-nowrap rounded-sm hover:underline outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[rgb(31,111,196)]';
const MORE_TEXT = moreLabel(FULL_ROW_COLUMNS);
const MORE_TITLE = `See all ${FULL_ROW_COLUMNS} columns of one row`;

const fieldText = (v: unknown) => (typeof v === 'string' ? JSON.stringify(v) : JSON.stringify(v)?.replace(/,"/g, ', "').replace(/},{/g, '}, {').replace(/":/g, '": ') ?? 'null');

function Cards({ text }: { text: string }) {
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(CARD_RE)) {
    const i = m.index ?? 0;
    if (i > at) parts.push(text.slice(at, i));
    const red = RED_SUITS.includes(m[0].slice(-1));
    parts.push(<span key={i} className={`font-semibold whitespace-nowrap ${red ? 'text-red-600' : ''}`}>{m[0]}</span>);
    at = i + m[0].length;
  }
  if (at < text.length) parts.push(text.slice(at));
  return <>{parts}</>;
}

function Result({ r }: { r: DataRow }) {
  const reduce = useReducedMotion();
  const [waited] = useState(r.net === null);
  const flash = waited && r.net !== null && !reduce;
  return (
    <motion.span key={r.net === null ? 'wait' : 'net'} data-result={r.net === null ? 'pending' : 'done'} className="inline-block rounded-sm px-s1 -mx-s1 whitespace-nowrap font-semibold"
      initial={flash ? { backgroundColor: FLASH } : false} animate={{ backgroundColor: 'rgba(35, 131, 226, 0)' }} transition={{ duration: 1.2, ease: EASE }}
      style={{ color: r.net === null ? MUTED : netColor(r.net) }}>
      {netText(r.net, r.bb)}
    </motion.span>
  );
}

function Did({ r, block = false }: { r: DataRow; block?: boolean }) {
  const d = didOf(r);
  return (
    <span title={cellText(r, 'did')} className={`${block ? 'flex flex-wrap' : 'flex whitespace-nowrap'} items-baseline gap-x-s2 min-w-0`}>
      <span data-move className={`font-semibold ${block ? 'truncate' : 'shrink-0'}`}>{d.move}</span>
      {d.note && <span data-did-note className="text-small truncate" style={{ color: MUTED }}>{d.note}</span>}
    </span>
  );
}

function Why({ r, clamp = true }: { r: DataRow; clamp?: boolean }) {
  const t = cellText(r, 'why');
  const none = !reasonOf(r);
  return <span data-why-text title={none ? undefined : t} className={`${clamp ? 'block truncate' : 'break-words'}`} style={none ? { color: MUTED } : undefined}>{t}</span>;
}

const MODEL_LOGO = 14;
function ModelName({ name }: { name: string }) {
  return <span className="flex items-center gap-s2 min-w-0 whitespace-nowrap"><LLMLogo model={name} size={MODEL_LOGO} /><span translate="no" title={name} className="font-semibold">{name}</span></span>;
}

function Cell({ r, k }: { r: DataRow; k: ColKey }) {
  const t = cellText(r, k);
  switch (k) {
    case 'model': return <ModelName name={r.model} />;
    case 'saw': return <span data-saw title={t} className="block truncate"><Cards text={t} /></span>;
    case 'did': return <Did r={r} />;
    case 'why': return <Why r={r} />;
    case 'result': return <Result r={r} />;
  }
}

function FrameHead({ children, clear = true }: { children: React.ReactNode; clear?: boolean }) {
  return <div className={`mb-s1 flex items-center gap-s3 h-8 ${clear ? 'md:pr-[180px] max-md:pr-[150px]' : ''} shrink-0 min-w-0 whitespace-nowrap`}>{children}</div>;
}

function MoreLink({ onOpen, phone = false }: { onOpen: () => void; phone?: boolean }) {
  return (
    <button type="button" {...{ [phone ? 'data-more-link' : 'data-more']: '' }} title={MORE_TITLE} onClick={onOpen}
      className={`${LINK} ${phone ? 'md:hidden self-start text-body' : 'h-8 w-full px-s2'}`} style={{ color: BLUE }}>
      {MORE_TEXT}
      <ArrowRight size={13} weight="bold" aria-hidden />
    </button>
  );
}

function DatasetView({ log, lit, hands, names, onRow }: { log: ReturnType<typeof useDataLog>; lit: string | null; hands: number | null; names: string[]; onRow: (r: DataRow | null) => void }) {
  const litRow = log.rows.find(r => r.key === lit);
  const [room, roomSize] = useSize<HTMLDivElement>();
  const [foot, footSize] = useSize<HTMLDivElement>();
  const fits = roomSize.h > 0 ? Math.max(1, Math.floor((roomSize.h - footSize.h - SPACE.s2 - CONTROL.md.h - 2) / ROW_H)) : log.rows.length;
  const rows = log.rows.slice(0, fits);
  const rowH = rows.length >= fits && roomSize.h > 0 ? Math.min(ROW_H + SPACE.s2, Math.floor((roomSize.h - footSize.h - SPACE.s2 - CONTROL.md.h - 2) / fits)) : ROW_H;
  return (
    <div className="relative h-full flex flex-col min-h-0">
      <FrameHead clear={false}>
        <h3 className="caps">The dataset</h3>
        <span data-lit-label className="text-body font-semibold tabular-nums truncate" style={{ color: BLUE }}>{litRow ? rowLabel(litRow.hand, litRow.turn) : ''}</span>
        <span className="ml-auto shrink-0 text-body tabular-nums" style={{ color: MUTED }}>{hands !== null ? `${hands.toLocaleString('en-US')} hands recorded` : ''}</span>
      </FrameHead>
      <div ref={room} className="min-h-0 flex-1 flex flex-col gap-s2">
        <div className="min-h-0 max-md:hidden">
          <div data-dataset-scroll className="overflow-hidden rounded-lg" style={{ boxShadow: `inset 0 0 0 1px ${RULE}` }}>
            <table aria-label="The dataset" className="w-full text-body leading-5 tabular-nums">
              <colgroup>{[...DATA_COLS.map(c => c.k), 'more' as const].map(k => <col key={k} className={COL_W[k]} />)}</colgroup>
              <thead>
                <tr className="h-8 text-left" style={{ color: MUTED, boxShadow: `inset 0 -1px 0 ${RULE}` }}>
                  {DATA_COLS.map(c => (
                    <th key={c.k} scope="col" data-col={c.k} className={`px-s2 font-semibold whitespace-nowrap ${COL_W[c.k]}`}>
                      {c.label}
                      {c.k === 'model' && <span aria-hidden data-name-sizer className="flex flex-col h-0 invisible">{names.map(n => <ModelName key={n} name={n} />)}</span>}
                    </th>
                  ))}
                  <th scope="col" data-col="more" className="p-0 font-semibold w-px"><MoreLink onOpen={() => onRow(null)} /></th>
                </tr>
              </thead>
              <tbody>
                {rows.map(r => {
                  const on = r.key === lit;
                  return (
                    <motion.tr key={r.key} data-dataset-row={r.key} data-lit={on || undefined}
                      initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3, ease: EASE }}
                      style={{ height: rowH, boxShadow: `inset 0 -1px 0 ${RULE}${on ? `, inset 2px 0 0 ${BLUE}` : ''}`, ...(on ? { background: 'rgba(35, 131, 226, 0.08)' } : null) }}>
                      {DATA_COLS.map(c => <td key={c.k} data-cell={c.k} className={`px-s2 align-middle whitespace-nowrap overflow-hidden ${SHRINK[c.k] ? 'max-w-0' : ''}`}><Cell r={r} k={c.k} /></td>)}
                      <td data-cell="more" aria-hidden onClick={() => onRow(r)} className="px-s2 cursor-pointer" style={{ maskImage: MORE_FADE, WebkitMaskImage: MORE_FADE }}>
                        <span className="block h-1.5 w-full rounded-full bg-[rgba(55,53,47,0.09)]" />
                      </td>
                    </motion.tr>
                  );
                })}
              </tbody>
            </table>
            {!log.rows.length && <p className="px-s2 py-s3 text-body" style={{ color: MUTED }}>No decisions yet; each one arrives here as a model acts.</p>}
          </div>
        </div>
        <ol aria-label="The dataset" data-dataset-cards className="md:hidden flex flex-col rounded-lg" style={{ boxShadow: `inset 0 0 0 1px ${RULE}` }}>
          {log.rows.slice(0, PHONE_ROWS).map(r => (
            <li key={r.key} data-lit={r.key === lit || undefined} className="flex flex-col gap-s1 px-s3 py-s2 text-small leading-snug min-w-0" style={{ boxShadow: `inset 0 -1px 0 ${RULE}` }}>
              <span className="flex items-baseline justify-between gap-s3 min-w-0"><Cell r={r} k="model" /><Result r={r} /></span>
              <span data-saw className="break-words" style={{ color: MUTED }}><Cards text={cellText(r, 'saw')} /></span>
              <Did r={r} block />
              <Why r={r} />
            </li>
          ))}
          {!log.rows.length && <li className="px-s3 py-s3 text-body" style={{ color: MUTED }}>No decisions yet; each one arrives here as a model acts.</li>}
        </ol>
        <MoreLink phone onOpen={() => onRow(null)} />
        <div ref={foot}>
        <p className="text-body" style={{ color: MUTED }}>
          <span data-dataset-more>{MORE_HINT}</span>
        </p>
        </div>
      </div>
      <div className="mt-auto pt-s3 shrink-0"><Waitlist id={WAITLIST_INPUT} /></div>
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

const ZERO = 'rgba(55, 53, 47, 0.4)';
const EDGE_FADE = 24;
const NAME_W = 'w-[30%]', VALUE_W = 'w-20', HANDS_W = 'w-24';
const GLIDE = 'motion-safe:transition-[left,width] motion-safe:duration-300 motion-safe:ease-out';
const at = ([lo, hi]: [number, number], v: number) => Math.min(100, Math.max(0, ((v - lo) / (hi - lo)) * 100));
const edgeMask = (l: boolean, r: boolean) => (l || r ? `linear-gradient(to right, ${l ? `transparent, black ${EDGE_FADE}px` : 'black'}, ${r ? `black calc(100% - ${EDGE_FADE}px), transparent` : 'black'})` : undefined);

function RankRow({ name, m, acting, scale, index }: { name: string; m: ModelStats | undefined; acting: boolean; scale: [number, number]; index: number }) {
  const color = familyColor(name) ?? BLUE;
  const ci = m?.bb100_ci;
  const [l, r] = ci ? [at(scale, ci[0]), at(scale, ci[1])] : [0, 0];
  return (
    <motion.li layout layoutDependency={index} transition={{ duration: 0.3 }} data-rank-row={name} className="flex items-center gap-s2 h-10 text-body tabular-nums">
      <span className={`flex items-center gap-s2 ${NAME_W} shrink-0 min-w-0`}>
        <LLMLogo model={name} size={16} />
        <span translate="no" className="font-bold truncate">{name}</span>
        {acting && <span className="shrink-0" style={{ color: MUTED }}>acting</span>}
      </span>
      <span data-rank-track className="relative flex-1 min-w-0 self-stretch">
        <span aria-hidden className={`absolute inset-y-0 w-px ${GLIDE}`} style={{ left: `${at(scale, 0)}%`, background: ZERO }} />
        {ci && <span aria-hidden data-rank-range className={`absolute top-1/2 -translate-y-1/2 h-1.5 rounded-full ${GLIDE}`}
          style={{ left: `${l}%`, width: `${r - l}%`, background: color, opacity: 0.25, maskImage: edgeMask(ci[0] < scale[0], ci[1] > scale[1]), WebkitMaskImage: edgeMask(ci[0] < scale[0], ci[1] > scale[1]) }} />}
        {m && <span aria-hidden data-rank-dot className={`absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ${GLIDE}`} style={{ left: `${at(scale, m.bb100)}%`, background: color }} />}
        {m && ci && <span className="sr-only">{ciTitle(m)}</span>}
      </span>
      <span className={`${VALUE_W} shrink-0 text-right font-bold whitespace-nowrap`} style={{ color: m ? netColor(m.bb100) : MUTED }}>{m ? signed(m.bb100, 1) : DASH}</span>
      <span className={`${HANDS_W} shrink-0 text-right whitespace-nowrap max-md:hidden`} style={{ color: MUTED }}>{m ? `${m.hands.toLocaleString('en-US')} hands` : ''}</span>
    </motion.li>
  );
}

function RankAxis({ scale }: { scale: [number, number] }) {
  const zero = at(scale, 0);
  const far = (v: number) => Math.abs(at(scale, v) - zero) >= 12;
  return (
    <div aria-hidden className="flex gap-s2 h-5 text-small tabular-nums" style={{ color: MUTED }}>
      <span className={`${NAME_W} shrink-0`} />
      <span className="relative flex-1 min-w-0">
        {far(scale[0]) && <span className="absolute left-0">{signed(scale[0], 0)}</span>}
        <span className={`absolute -translate-x-1/2 ${GLIDE}`} style={{ left: `${zero}%` }}>0</span>
        {far(scale[1]) && <span className="absolute right-0">{signed(scale[1], 0)}</span>}
      </span>
      <span className={`${VALUE_W} shrink-0`} />
      <span className={`${HANDS_W} shrink-0 max-md:hidden`} />
    </div>
  );
}

function StatsView({ acting, seated, onStats }: { acting: string | null; seated: string[]; onStats: () => void }) {
  const { stats, tables } = useLive();
  const byName = new Map(stats?.models.filter(m => m.hands > 0).map(m => [m.name, m]));
  const names = [...new Set(seated)];
  const known = names.flatMap(n => byName.get(n) ?? []).sort((x, y) => y.bb100 - x.bb100);
  const rows = [...known.map(m => m.name), ...names.filter(n => !byName.has(n))];
  const scale = rankScale(known);
  const figures: [string, string][] = [
    ['Hands recorded', stats ? stats.scope.hands.toLocaleString('en-US') : '–'],
    ['Models', stats ? String(stats.models.length) : '–'],
    ['Tables', tables.length ? String(tables.length) : '–'],
  ];
  return (
    <div data-stats-view className="h-full flex flex-col min-h-0">
      <FrameHead>
        <h3 className="caps"><Caps text="bb/100" /></h3>
      </FrameHead>
      <div className="flex-1 min-h-0 flex flex-col justify-center">
        {stats ? rows.length > 0 && <>
          <ol aria-label="bb/100 by seated model, best first" className="flex flex-col shrink-0">
            {rows.map((n, i) => <RankRow key={n} name={n} m={byName.get(n)} acting={n === acting} scale={scale} index={i} />)}
          </ol>
          <RankAxis scale={scale} />
        </> : <div className="flex-1 grid place-items-center text-body" style={{ color: MUTED }}>The stats arrive with the stream.</div>}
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
  return (
    <button ref={ref} type="button" data-detail-action={step} aria-expanded={open} aria-controls={`about-detail-${step}`} onClick={onToggle}
      className={`${PILL.md} gap-s2 bg-white hover:bg-[rgba(35,131,226,0.08)]`} style={{ color: BLUE, borderColor: BLUE }}>
      <Eye size={15} weight="bold" aria-hidden />
      {info.detail}
    </button>
  );
}

type SheetOf = { k: string; title: string; cover: Cover };
const stepSheet = (n: Step): SheetOf => ({ k: String(n), title: stepInfo(n).sheet ?? '', cover: stepInfo(n).cover });
const CAVEATS_SHEET: SheetOf = { k: 'caveats', title: 'Caveats', cover: 'whole' };

function Sheet({ of: { k, title, cover }, side, note, onClose, children }: { of: SheetOf; side: Side; note?: string; onClose: () => void; children: React.ReactNode }) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.focus({ preventScroll: true }); }, []);
  const part = cover === 'side';
  const from = part ? { opacity: 0, x: side === 'left' ? -16 : 16 } : { opacity: 0, y: -12 };
  const place = part
    ? `md:top-[52px] md:w-[45%] md:max-h-[calc(100%-68px)] ${side === 'left' ? 'md:left-s4' : 'md:right-s4'}`
    : 'md:top-s4 md:inset-x-s4 md:max-h-[calc(100%-32px)]';
  return (
    <motion.div ref={ref} role="dialog" aria-labelledby={`about-detail-${k}-title`} id={`about-detail-${k}`} data-detail={k} data-cover={cover} tabIndex={-1}
      initial={from} animate={{ opacity: 1, x: 0, y: 0 }} exit={from} transition={reduce ? { duration: 0 } : { duration: 0.24, ease: EASE }}
      className={`z-50 flex flex-col bg-white outline-none rounded-lg md:absolute md:h-fit ${place} max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:max-h-[80svh] max-md:rounded-b-none`}
      style={{ boxShadow: 'rgba(15, 15, 15, 0.1) 0px 0px 0px 1px, rgba(15, 15, 15, 0.12) 0px 8px 28px' }}>
      <div className="flex items-center justify-between gap-s3 h-8 shrink-0 mx-s4 mt-s3 mb-s2">
        <h3 id={`about-detail-${k}-title`} className="flex items-baseline gap-s2 min-w-0 whitespace-nowrap">
          <span className="text-lead font-bold">{title}</span>
          {note && <span data-detail-note className="text-body truncate" style={{ color: MUTED }}>{note}</span>}
        </h3>
        <button type="button" data-detail-close onClick={onClose} aria-label={`Close ${title.toLowerCase()}`}
          className="grid place-items-center size-8 -mr-s2 shrink-0 rounded-full hover:bg-[rgba(55,53,47,0.06)] outline-none focus-visible:[outline:2px_solid_rgb(35,131,226)]" style={{ color: TEXT }}>
          <X size={16} weight="bold" aria-hidden />
        </button>
      </div>
      <div data-detail-body className="panel-scroll min-h-0 overflow-auto px-s4 pb-s4 [--bar-k:1]">{children}</div>
    </motion.div>
  );
}

function Column({ id, title, action, children }: { id: string; title: React.ReactNode; action: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-labelledby={`next-${id}`} data-next={id} className="flex flex-col items-start gap-s3 min-w-0 py-s6 text-body leading-normal md:text-small md:py-0 md:px-s8 md:first:pl-0 md:last:pr-0">
      <h3 id={`next-${id}`} data-next-title className={LABEL} style={{ color: MUTED }}>{title}</h3>
      <div data-next-lines className="flex flex-col min-w-0">{children}</div>
      <div data-next-action className="flex items-center md:mt-auto md:h-ctl">{action}</div>
    </section>
  );
}

function slotBox(e: HTMLElement): { x: number; y: number; z: number } {
  const r = e.getBoundingClientRect(), c = getComputedStyle(e), z = r.width / (parseFloat(c.width) || r.width || 1);
  return { x: r.left + parseFloat(c.paddingLeft) * z, y: r.top + parseFloat(c.paddingTop) * z, z };
}

function useSlot(views: React.RefObject<HTMLDivElement | null>) {
  const [slot, setSlot] = useState<WhySlot | null>(null);
  useLayoutEffect(() => {
    const pic = views.current?.querySelector<HTMLElement>('[data-picture="table"]');
    if (!pic) return;
    const read = () => {
      const c = getComputedStyle(pic);
      const w = parseFloat(c.width) - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight), h = parseFloat(c.height) - parseFloat(c.paddingTop) - parseFloat(c.paddingBottom);
      setSlot(s => (s && s.w === w && s.h === h ? s : { w, h }));
    };
    const ro = new ResizeObserver(read);
    ro.observe(pic);
    read();
    return () => ro.disconnect();
  }, [views]);
  return slot;
}

function useSlide(views: React.RefObject<HTMLDivElement | null>, slide: Slide | null, done: (s: Slide) => void) {
  const end = useRef(done);
  useEffect(() => { end.current = done; });
  useLayoutEffect(() => {
    if (!slide) return;
    const root = views.current, how = root?.querySelector<HTMLElement>('[data-picture="table"]'), why = root?.querySelector<HTMLElement>('[data-why-group]');
    if (!how || !why) { end.current(slide); return; }
    const [mover, other] = slide.to === 'why' ? [why, how] : [how, why];
    const from = slotBox(other);
    for (const e of [mover, other]) e.getAnimations().forEach(a => { if (a.id === 'about-slide') a.cancel(); });
    const at = slotBox(mover);
    const anim = mover.animate(slideFrames((from.x - at.x) / at.z, (from.y - at.y) / at.z), { duration: SLIDE_MS, easing: 'ease-in-out', id: 'about-slide' });
    anim.finished.then(() => end.current(slide), () => {});
  }, [views, slide]);
}

const LOOP = 'rgba(55, 53, 47, 0.45)';
function LoopRail() {
  return (
    <>
      <span aria-hidden data-loop-back className="absolute left-s1 w-[calc(var(--spacing-s3)+13px)] -top-0.5 -bottom-0.5 md:top-[calc(12.5%-34px)] md:bottom-[calc(12.5%-34px)] rounded-[10px] border-2" style={{ borderColor: LOOP }} />
      <svg aria-hidden data-loop-arrow viewBox="0 0 14 10" width={14} height={10} className="absolute left-[calc(var(--spacing-s3)+9px)] top-s2 md:top-[calc(12.5%-24px)]">
        <path d="M0 0H14L7 10Z" fill={LOOP} />
      </svg>
      <svg aria-hidden data-loop-up viewBox="0 0 14 10" width={14} height={10} className="absolute left-[-1px] top-[calc(50%-5px)]">
        <path d="M0 10H14L7 0Z" fill={LOOP} />
      </svg>
    </>
  );
}

export default function About({ heading = 'h2', room = ABOUT_ROOM }: { heading?: 'h1' | 'h2'; room?: number }) {
  const g = useLive();
  const { actor, gameState, stats, tableKey } = g;
  const [loop, setLoop] = useState(LOOP_START);
  const steer = (e: LoopEvent) => setLoop(l => loopAfter(l, e));
  const { live, pinned } = loop;
  const view: Step = loopShows(loop);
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
  const [tab, setTab] = useState<View>(DEFAULT_VIEW);
  const [whyWarm, setWhyWarm] = useState(false);
  const warmWhy = (e: React.SyntheticEvent) => { if (!whyWarm && (e.type === 'focus' || (e.target as Element).closest('#about-tab-why'))) setWhyWarm(true); };
  const article = useRef<HTMLElement>(null);
  const shown = useShown(article);
  const runs = loopRuns(loop, tab === 'how', shown.onScreen, shown.visible);
  useEffect(() => {
    if (!runs) return;
    const t = setTimeout(() => setLoop(l => loopAfter(l, { kind: 'tick' })), STEP_MS);
    return () => clearTimeout(t);
  }, [runs, live]);
  const reduceMotion = !!useReducedMotion();
  const [slide, setSlide] = useState<Slide | null>(null);
  const views = useRef<HTMLDivElement>(null);
  const slot = useSlot(views);
  useSlide(views, slide, s => setSlide(now => (now === s ? null : now)));
  const [caveats, setCaveats] = useState(false);
  const caveatsButton = useRef<HTMLButtonElement>(null);
  const [detail, setDetail] = useState<Step | null>(null);
  const [picked, setPicked] = useState<DataRow | null>(null);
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
      steer({ kind: 'pin', step: e.step });
      setCaveats(false);
      const f = frame.current, who = e.step === 1 ? a : r;
      const at = f && who >= 0 ? f.querySelector(`[data-picture="table"] ${seat(who)} [data-lod-logo]`)?.getBoundingClientRect() : null;
      const box = f?.getBoundingClientRect();
      setSide(sheetSide(at && box ? at.left + at.width / 2 - box.left : null, box?.width ?? 0));
    }
    const next = detailAfter(detail, e);
    setDetail(next);
    const back = e.step === 3 ? [...(frame.current?.querySelectorAll<HTMLElement>('[data-more], [data-more-link]') ?? [])].find(b => b.offsetParent) : actions.current[e.step];
    if (next === null && e.kind !== 'step') back?.focus({ preventScroll: true });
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
  useEffect(() => {
    if (!caveats) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      setCaveats(false);
      caveatsButton.current?.focus({ preventScroll: true });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [caveats]);
  const closeCaveats = () => {
    setCaveats(false);
    caveatsButton.current?.focus({ preventScroll: true });
  };
  const toggleCaveats = () => {
    if (caveats) return closeCaveats();
    setDetail(null);
    setCaveats(true);
  };
  const choose = (v: View) => {
    setSlide(s => slideOf(tab, v, onTable, reduceMotion, (s?.n ?? 0) + 1));
    setTab(v);
    if (v === 'how') return;
    setCaveats(false);
    setDetail(null);
  };
  const [jumps, setJumps] = useState(0);
  const focused = useRef(0);
  useEffect(() => {
    if (!jumps || focused.current === jumps || tab !== 'how' || view !== WAITLIST_STEP) return;
    let raf = 0, tries = 0;
    const attempt = () => {
      const input = document.getElementById(WAITLIST_INPUT);
      input?.focus({ preventScroll: true });
      if (input && document.activeElement === input) focused.current = jumps;
      else if (++tries < 600) raf = requestAnimationFrame(attempt);
    };
    attempt();
    return () => cancelAnimationFrame(raf);
  }, [jumps, tab, view]);
  const toWaitlist = () => {
    const j = waitlistJump();
    choose(j.view);
    steer({ kind: 'pin', step: j.step });
    setCaveats(false);
    setJumps(n => n + 1);
  };

  const spot = view === 1 ? everySeat(gameState) : NO_SPOT;
  const marks: Mark[] =
    view === 1 ? (hot ? promptMarks(hot as PromptHot, a) : [])
    : view === 2 ? replyMarks(hot as ReplyPart | null)
    : [];
  const fromTable = (t: Element) => {
    const k = view === 1 ? promptPartAt(t, a)
      : view === 2 ? (t.closest('[data-caption]') ? 'reason' : null)
      : null;
    setHotAt(k ? { view, k } : null);
  };
  const toStats = () => pageTo('stats');

  const litKey = answered.real && log.rows.some(x => x.key === answered.key) ? answered.key : newestOn(log, tableKey);
  const chosen = picked && (log.rows.find(x => x.key === picked.key) ?? picked);
  const sheetRow = chosen ?? log.rows.find(x => x.key === litKey) ?? EXAMPLE_DATA_ROW;
  const sheetReal = sheetRow !== EXAMPLE_DATA_ROW;
  const openRow = (row: DataRow | null) => {
    setPicked(row);
    if (detail !== 3) send({ kind: 'toggle', step: 3 });
  };
  const H = heading === 'h1' ? 'h1' : 'h2';
  const seated = [...new Set(g.tables.flatMap(t => t.gameState?.players.map(p => p.name).filter(Boolean) ?? []))];
  const sections = promptSections(asked.prompt);
  const close = (step: Step) => () => send({ kind: 'close', step });

  const sheets: Partial<Record<Step, React.ReactNode>> = {
    1: (
      <Sheet of={stepSheet(1)} side={side} note={asked.real ? `sent to ${asked.player}` : 'an example'} onClose={close(1)}>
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
                  <h5 className="caps" style={{ color: hot === s.id ? BLUE : MUTED }}>{SECTION_LABEL[s.id]}</h5>
                  <p className="whitespace-pre-wrap">{s.text}</p>
                </section>
              ))}
            </div>
          </Block>
        </div>
      </Sheet>
    ),
    2: (
      <Sheet of={stepSheet(2)} side={side} note={answered.real ? `from ${answered.player}` : 'an example'} onClose={close(2)}>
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
      <Sheet of={stepSheet(3)} side={side} note={sheetReal ? rowLabel(sheetRow.hand, sheetRow.turn) : 'an example'} onClose={close(3)}>
        <div data-full-row className="flex flex-col gap-s4 text-body leading-normal">
          <p data-full-row-lead>The row above is a summary. This is the full row.</p>
          <div className="md:columns-2 md:gap-x-s6">
            {rowGroups(sheetRow, sheetReal).map(g => (
              <section key={g.k} data-row-group={g.k} aria-labelledby={`about-row-${g.k}`} className="break-inside-avoid pb-s4 flex flex-col gap-s1 min-w-0">
                <h4 id={`about-row-${g.k}`} className="caps">{g.title}</h4>
                <dl data-row-fields className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-s3 gap-y-s1 rounded px-s3 py-s2 text-small leading-snug" style={BOX}>
                  {g.fields.map(([k, v, real]) => (
                    <div key={k} className="contents">
                      <dt style={{ color: MUTED }}>{k}</dt>
                      <dd data-row-field={k} data-example={real ? undefined : ''} className="break-words min-w-0" style={real ? undefined : { color: MUTED }}>{fieldText(v)}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
        </div>
      </Sheet>
    ),
  };

  const stepButton = (st: typeof STEPS[number]) => {
    const on = view === st.n;
    return (
      <button type="button" data-step={st.n} aria-pressed={pinned === st.n} aria-current={on ? 'step' : undefined} onClick={() => { setCaveats(false); steer({ kind: 'click', step: st.n }); }}
        className={`relative flex items-center gap-s3 w-full h-full rounded-xl px-s3 text-left motion-safe:transition-colors ${on ? '' : 'hover:bg-[rgba(55,53,47,0.04)]'}`}
        style={on ? { background: 'rgba(35, 131, 226, 0.07)' } : undefined}>
        <span aria-hidden className="relative z-10 grid place-items-center size-8 shrink-0 rounded-full text-body font-bold tabular-nums motion-safe:transition-colors"
          style={on ? { background: BLUE, color: 'white' } : { background: 'var(--page)', boxShadow: `inset 0 0 0 1.5px ${RULE}`, color: MUTED }}>
          {st.n}
        </span>
        <span data-copy className={`text-title leading-7 font-bold md:tracking-tight md:whitespace-nowrap motion-safe:transition-opacity ${on ? '' : 'opacity-55'}`}>{st.title}</span>
      </button>
    );
  };
  const fade = (on: boolean, instant = false) => `${instant ? '' : `motion-safe:duration-(--fade-ms) ${on ? 'motion-safe:transition-opacity' : 'motion-safe:transition-[opacity,visibility]'}`} ${on ? '' : 'opacity-0 invisible'}`;
  const how = tab === 'how';
  const late = (to: View) => (slide?.to === to ? 'motion-safe:delay-(--fade-ms)' : '');
  const hold = (on: boolean) => (on ? '' : 'motion-safe:transition-[visibility] motion-safe:duration-(--fade-ms) invisible');
  const picture = stepInfo(view).picture;

  const panel = (v: View) => ({
    id: `about-view-${v}`,
    role: 'tabpanel',
    'aria-labelledby': `about-tab-${v}`,
    'data-view-panel': v,
    'aria-hidden': tab !== v || undefined,
    inert: tab !== v || undefined,
  });
  return (
    <article ref={article} data-about data-about-view={tab} data-step-focus={view}
      className={`flex flex-col text-lead leading-normal w-full max-w-[calc(var(--col-w,1328px)/var(--k,1))] mx-auto ${tab === 'how' ? 'md:h-(--about-h)' : tab === 'why' ? 'md:h-(--about-why-h)' : 'md:h-(--about-room)'}`}
      style={{ color: TEXT, '--fade-ms': `${FADE_MS}ms`, '--about-room': `calc(100svh / var(--k, 1) - ${room}px)`, '--about-fw': `calc((var(--about-room) - ${FRAME_CHROME + KEEP}px) * ${TABLE.w / TABLE.h})`, '--about-frame-w': `min(var(--about-fw), min(100cqw, var(--col-w, 1328px) / var(--k, 1)) - ${STEPS_MIN + SPACE.s8 + KEEP}px)`, '--about-h': `min(var(--about-room) - ${KEEP}px, ${FRAME_CHROME}px + var(--about-frame-w) * ${TABLE.h / TABLE.w})`, '--about-why-h': `min(var(--about-room), var(--about-h) + ${WHY_EXTRA}px)`, '--about-panel-h': `calc(var(--about-h) - ${HEAD + GAP}px)` } as React.CSSProperties}>
      <header data-intro onPointerOver={warmWhy} onFocus={warmWhy} className="flex flex-col items-start gap-s3 shrink-0 md:flex-row md:items-center md:justify-between md:gap-x-s6 md:h-ctl">
        <H className="sr-only">About No-LLMit</H>
        <Tabs label="About" id="about" options={VIEWS} value={tab} onChange={choose} after={viewAfterKey} className="max-md:w-full" />
      </header>
      <div ref={views} className="mt-s6 grid grid-cols-[minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)] md:flex-1 md:min-h-0">
        <section {...panel('how')} className={`[grid-area:1/1] flex flex-col min-h-0 min-w-0 md:self-start md:h-(--about-panel-h) ${hold(how)}`}>
          <div className="flex flex-col gap-s6 md:grid md:grid-cols-[minmax(400px,1fr)_minmax(0,var(--about-frame-w))] md:gap-x-s8 md:flex-1 md:min-h-0">
            <section aria-label="How it works" data-region="steps" className={`flex flex-col min-h-0 min-w-0 ${fade(how)} ${late('how')}`}>
              <ol aria-label="How it works" aria-describedby="about-loop" className="relative flex-1 min-h-0 flex flex-col max-md:gap-s2">
                <LoopRail />
                {STEPS.map(st => <li key={st.n} className="md:flex-1 md:min-h-0 max-md:h-16">{stepButton(st)}</li>)}
              </ol>
              <p id="about-loop" className="sr-only">The four steps repeat for every decision.</p>
              <p data-hours className="flex flex-wrap items-center gap-x-s2 mt-s3 min-h-8 shrink-0 px-s3 text-body md:flex-nowrap md:whitespace-nowrap" style={{ color: MUTED }}>
                <span>Open 9am to 9pm ET, about {HANDS_A_DAY} hands a day.</span>
                <button ref={caveatsButton} type="button" data-caveats aria-expanded={caveats} aria-controls="about-detail-caveats" onClick={toggleCaveats}
                  className="font-semibold rounded-sm hover:underline outline-none focus-visible:[outline:2px_solid_rgb(35,131,226)]" style={{ color: BLUE }}>
                  Caveats
                </button>
              </p>
            </section>
            <div data-region="frame" data-frame data-subject={picture}
              ref={frame} className="relative min-h-0 min-w-0 md:h-full max-md:min-h-[560px] max-md:flex max-md:flex-col">
              <div data-picture="table" aria-hidden={!onTable} inert={!onTable || undefined}
                className={`relative z-10 md:absolute md:inset-0 ${view === 3 ? 'max-md:hidden' : ''} ${fade(onTable && how, slide !== null)} ${onTable && how ? 'visible' : ''}`}
                onPointerOver={e => fromTable(e.target as Element)} onPointerLeave={e => { if (e.pointerType !== 'touch') setHotAt(null); }}>
                {tableKept && <LiveTable fill quiet layer={view} marks={onTable ? marks : []} dim={onTable && hot !== null} spot={onTable && hot === null ? spot : NO_SPOT} status={<StatusLine />} />}
              </div>
              <div data-picture="dataset" aria-hidden={view !== 3} inert={view !== 3 || undefined} className={`${view === 3 ? 'max-md:relative' : 'absolute'} md:absolute inset-0 overflow-hidden ${fade(how && view === 3)}`}>
                <DatasetView log={log} lit={litKey} hands={stats?.scope.hands ?? null} names={seated} onRow={openRow} />
              </div>
              <div data-picture="stats" aria-hidden={view !== 4} inert={view !== 4 || undefined} className={`absolute inset-0 overflow-hidden ${fade(how && view === 4)}`}>
                <StatsView acting={acting} seated={gameState?.players.map(p => p.name).filter(Boolean) ?? []} onStats={toStats} />
              </div>
              {stepInfo(view).detail && <div className={`${fade(how)} z-40 md:absolute md:top-0 md:right-0 max-md:relative max-md:order-first max-md:flex max-md:justify-end max-md:px-s4 max-md:pt-s4`}>
                <DetailAction key={view} step={view} open={detail === view} onToggle={() => { setPicked(null); send({ kind: 'toggle', step: view }); }} ref={el => { actions.current[view] = el; }} />
              </div>}
              <AnimatePresence>
                {detail !== null && <div key={detail} className="contents">{sheets[detail]}</div>}
                {caveats && (
                  <div key="caveats" className="contents">
                    <Sheet of={CAVEATS_SHEET} side="left" onClose={closeCaveats}>
                      <div className="flex flex-col gap-s4 text-lead leading-normal">{CAVEATS.map(([h, l]) => <Fact key={h} head={h} line={l} />)}</div>
                    </Sheet>
                  </div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </section>
        <section {...panel('why')} tabIndex={tab === 'why' ? 0 : -1}
          className={`[grid-area:1/1] flex flex-col items-start min-h-0 min-w-0 outline-none focus-visible:[outline:2px_solid_rgb(35,131,226)] ${hold(tab === 'why')}`}>
          <WhyReplay shown={tab === 'why'} on={tab === 'why' && slide === null} instant={slide !== null} late={slide?.to === 'why'} slot={slot} warm={whyWarm || shown.onScreen} />
        </section>
        <section {...panel('next')} className={`[grid-area:1/1] flex flex-col md:justify-center md:items-center min-h-0 min-w-0 ${fade(tab === 'next')}`}>
          <div data-next-rows className={`w-full flex flex-col divide-y divide-[rgba(55,53,47,0.16)] md:w-fit md:max-w-full md:grid md:grid-cols-[repeat(3,max-content)] md:divide-y-0 md:divide-x ${tab === 'next' ? 'motion-safe:animate-[fade-in_var(--fade-ms)_ease-out]' : ''}`}>
            <Column id="donations" title="Donations" action={<DonateButton />}>
              <p className="md:whitespace-nowrap"><OwnerLine line={DONATION[0]} /></p>
              <p className="md:whitespace-nowrap">{DONATION[1]}</p>
              {DONATION.slice(2).map(line => <p key={line} className="md:whitespace-nowrap" style={{ color: MUTED }}>{line}</p>)}
            </Column>
            <Column id="dataset" title="Open-source dataset" action={
              <a href={`#${WAITLIST_INPUT}`} data-to-waitlist onClick={e => { e.preventDefault(); toWaitlist(); }}
                className="inline-flex items-center gap-s1 text-body font-semibold whitespace-nowrap rounded-sm hover:underline outline-none focus-visible:[outline:2px_solid_rgb(35,131,226)]" style={{ color: BLUE }}>
                Join the dataset waitlist
                <ArrowRight size={13} weight="bold" aria-hidden />
              </a>
            }>
              <p className="font-bold md:whitespace-nowrap">Every hand history joins a free, open-source dataset on {DATASET_DATE}.</p>
              <p className="md:whitespace-nowrap" style={{ color: MUTED }}>Parquet on Hugging Face, CC BY 4.0, updated every night.</p>
            </Column>
            <Column id="play" title={<>Play vs. <span className="normal-case">LLMs</span></>} action={<PlaySoonButton />}>
              <p className="md:whitespace-nowrap">Take on the models yourself.</p>
            </Column>
          </div>
        </section>
      </div>
    </article>
  );
}
