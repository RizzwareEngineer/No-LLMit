'use client';

import { createContext, useContext, useMemo, useRef, useState } from 'react';
import { NO_TURNS, aboutTurns, type AboutTurns } from '@/lib/aboutTurn';
import { EMPTY_LOG, logDecisions, type DataLog } from '@/lib/aboutData';
import { useReducedMotion } from 'motion/react';
import PokerTable from '@/components/PokerTable';
import { Caption } from '@/components/ReasoningPanel';
import Fit from '@/components/Fit';
import { useGameState } from '@/hooks/useGameState';
import { useLayout } from '@/lib/tableSwitches';
import { BLUE } from '@/lib/stats';
import { NO_SPOT, seatLight, type SeatLight, type Spot } from '@/lib/aboutSpot';
import { useSettle } from '@/lib/settle';

type Game = ReturnType<typeof useGameState>;
export type LiveValue = Game & { actor: number; tableKey: string | null; turns?: AboutTurns; log?: DataLog; wake?: number };
export const LiveCtx = createContext<LiveValue | null>(null);
export const useLive = () => useContext(LiveCtx)!;

export function liveValueOf(g: Game, tableKey: string | null): LiveValue {
  const actor = g.displayState?.playerIdx ?? g.gameState?.currentPlayerIdx ?? -1;
  return { ...g, actor, tableKey };
}

export function useLiveValue(g: Game, tableKey: string | null): LiveValue {
  const [turns, setTurns] = useState(NO_TURNS);
  const nextTurns = aboutTurns(turns, tableKey, g.gameState, g.displayState);
  if (nextTurns !== turns) setTurns(nextTurns);
  const [log, setLog] = useState(EMPTY_LOG);
  const nextLog = logDecisions(log, g.tables.map(t => ({ key: t.key, gameState: t.gameState, display: t.display, startingStack: t.startingStack })));
  if (nextLog !== log) setLog(nextLog);
  return useMemo(() => ({ ...liveValueOf(g, tableKey), turns: nextTurns, log: nextLog }), [g, tableKey, nextTurns, nextLog]);
}

export function LiveHold({ on, children }: { on: boolean; children: React.ReactNode }) {
  const live = useContext(LiveCtx);
  const [held, setHeld] = useState({ live, on, wake: 0 });
  if (on && (held.live !== live || !held.on)) setHeld({ live, on, wake: held.on || held.live === live ? held.wake : held.wake + 1 });
  if (!on && held.on) setHeld({ ...held, on });
  const shown = on ? live : held.live, wake = on && !held.on && held.live !== live ? held.wake + 1 : held.wake;
  const value = useMemo(() => (shown ? { ...shown, wake } : null), [shown, wake]);
  return <LiveCtx.Provider value={value}>{children}</LiveCtx.Provider>;
}

export type Mark = { n: number | string; sel: string; all?: boolean; look?: 'ring' | 'tint' | 'tight' | 'spot'; part?: string; strong?: boolean };

export function LiveTable({ marks = [], caption = true, under, className = '', status, dim = false, spot = NO_SPOT, fill = false, layer, quiet = false }: { marks?: Mark[]; caption?: boolean; under?: React.ReactNode; className?: string; status?: React.ReactNode; dim?: boolean; spot?: Spot; fill?: boolean; layer?: string | number; quiet?: boolean }) {
  const g = useLive();
  const mounted = useLayout();
  const gs = g.gameState;
  const players = gs?.players ?? [];
  const street = gs?.street ?? 'preflop';
  const handNumber = gs?.handNumber ?? 0;
  const d = g.displayState;
  const winners = gs?.winners ?? [];
  const winnersByIdx = street === 'complete' ? winners.reduce((acc, w) => {
    acc[w.playerIdx] ??= { amount: 0, handDesc: w.handDesc || w.handType };
    acc[w.playerIdx].amount += w.amount;
    return acc;
  }, {} as Record<number, { amount: number; handDesc: string }>) : {};
  const seatStats = useMemo(() => (g.stats ? Object.fromEntries(g.stats.models.map(m => [m.name, m])) : undefined), [g.stats]);
  const onClock = d?.phase === 'thinking' || d?.phase === 'reasoning';
  const table = (
    <PokerTable
      key={g.wake}
      players={players}
      currentPlayerIdx={quiet ? -1 : g.actor}
      communityCards={gs?.communityCards ?? []}
      pot={gs?.pot ?? 0}
      winnersByIdx={winnersByIdx}
      nextDealAt={street === 'complete' ? g.dealAt : null}
      thinkingPlayerIdx={onClock && !quiet ? d.playerIdx : undefined}
      buttonDetermination={g.buttonDetermination}
      notice={g.tableNotice}
      street={street}
      handNumber={handNumber}
      stats={seatStats}
      display={d}
      clock={onClock && !quiet ? g.clock : null}
      view={g.tableKey}
      surface="about"
      epoch={g.epoch}
    />
  );
  const box = useRef<HTMLDivElement>(null);
  const fit = fill ? <div className="flex-1 min-h-0 flex flex-col justify-center"><Fit w={1000} contain>{table}</Fit></div> : <Fit w={1000}>{table}</Fit>;
  return (
    <div ref={box} data-live-table className={`relative ${fill && mounted === 'desk' ? 'h-full flex flex-col' : ''} ${className}`} style={{ '--oval-h': '460px', '--phone-slack': '0px' } as React.CSSProperties}>
      {status}
      {mounted === 'desk' ? fit : mounted === 'phone' ? table : <div className="aspect-[1000/642] max-md:h-[460px]" />}
      {caption && <div className="mt-s3 shrink-0">{under ?? <Caption displayState={d} blank={players.length === 0} turnKey={d ? `${handNumber}:${d.turn}` : ''} pace={gs?.pace} />}</div>}
      <Marks key={layer} box={box} marks={marks} dim={dim} spot={spot} />
    </div>
  );
}

type Box = { x: number; y: number; w: number; h: number };
type Drawn = Box & { n: Mark['n']; part?: string; strong?: boolean; ring: boolean; tight: boolean; lamp: boolean };
type SeatBox = Box & { seat: number; light: SeatLight };
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const VEIL = 0.6;
const SEAT_HOLE: Record<SeatLight, number> = { spot: 1, even: 1, lit: 0.4 };
const SEAT_RING: Record<SeatLight, React.CSSProperties> = {
  spot: { boxShadow: `0 0 0 2.5px ${BLUE}, 0 0 24px 8px rgba(35, 131, 226, 0.45)`, background: 'rgba(35, 131, 226, 0.1)' },
  even: { boxShadow: `0 0 0 1.5px ${BLUE}, 0 0 0 3px rgba(35, 131, 226, 0.15)`, background: 'transparent' },
  lit: { boxShadow: '0 0 0 1px rgba(35, 131, 226, 0.3), 0 0 0 0 rgba(35, 131, 226, 0)', background: 'transparent' },
};
const seatSel = (i: number) => [`[data-seat="${i}"] [data-lod-logo]`, `[data-seat="${i}"] [data-seat-top] [data-lod-text] > :first-child`];
const union = (rs: DOMRect[]): DOMRect | null => {
  if (!rs.length) return null;
  const l = Math.min(...rs.map(r => r.left)), t = Math.min(...rs.map(r => r.top)), r = Math.max(...rs.map(x => x.right)), b = Math.max(...rs.map(x => x.bottom));
  return new DOMRect(l, t, r - l, b - t);
};

function Marks({ box, marks, dim, spot }: { box: React.RefObject<HTMLDivElement | null>; marks: Mark[]; dim: boolean; spot: Spot }) {
  const reduce = useReducedMotion();
  const [at, setAt] = useState<Drawn[]>([]);
  const [seats, setSeats] = useState<SeatBox[]>([]);
  const [{ w, h }, setSize] = useState({ w: 0, h: 0 });
  const key = marks.map(m => `${m.n}:${m.sel}:${m.all ? 1 : 0}:${m.look ?? ''}:${m.part ?? ''}:${m.strong ? 1 : 0}`).join('|') + `#${spot.lit.join(',')}@${spot.on}`;
  const on = marks.length > 0 || spot.lit.length > 0;
  const last = useRef('');
  useSettle(box, () => {
    {
      const el = box.current, b = el?.getBoundingClientRect(), z = b && el!.offsetWidth ? b.width / el!.offsetWidth : 1;
      if (el && b) {
        const drawn = (x?: DOMRect | null): x is DOMRect => !!x && x.width > 0 && x.height > 0;
        const local = (r: DOMRect): Box => ({ x: (r.left - b.left) / z, y: (r.top - b.top) / z, w: r.width / z, h: r.height / z });
        const next = marks.flatMap(m => {
          const ring = m.look ? m.look !== 'tint' : m.n !== '', tight = m.look === 'tight', lamp = m.look === 'spot';
          const rs = m.all
            ? m.sel.split(' || ').map(q => [...el.querySelectorAll(q)].map(e => e.getBoundingClientRect()).filter(drawn)).find(x => x.length) ?? []
            : [m.sel.split(' || ').map(q => el.querySelector(q)?.getBoundingClientRect()).find(drawn)].filter(drawn);
          return rs.map(r => ({ n: m.n, part: m.part, strong: m.strong, ring, tight, lamp, ...local(r) }));
        });
        const lit = spot.lit.flatMap(i => {
          const r = union(seatSel(i).flatMap(q => [...el.querySelectorAll(q)].map(e => e.getBoundingClientRect()).filter(drawn)));
          const light = seatLight(spot, i);
          return r && light ? [{ seat: i, light, ...local(r) }] : [];
        });
        const bw = el.offsetWidth, bh = el.offsetHeight, text = `${JSON.stringify(next)}${JSON.stringify(lit)}${bw}x${bh}#${key}`;
        if (text === last.current) return false;
        last.current = text;
        setAt(prev => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
        setSeats(prev => (JSON.stringify(prev) === JSON.stringify(lit) ? prev : lit));
        setSize(prev => (prev.w === bw && prev.h === bh ? prev : { w: bw, h: bh }));
        return true;
      }
      return false;
    }
  }, on);
  const shown = marks.length ? at : [];
  const lit = spot.lit.length ? seats : [];
  const ease = reduce ? undefined : `300ms ${EASE}`;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-30">
      {(dim || lit.length > 0) && w > 0 && (
        <svg data-veil width={w} height={h} className="absolute inset-0">
          <mask id="about-veil">
            <rect width={w} height={h} fill="white" />
            {shown.map((m, i) => <rect key={`m${i}`} x={m.x - 4} y={m.y - 4} width={m.w + 8} height={m.h + 8} rx={6} fill="black" />)}
            {lit.map(s => <rect key={`s${s.seat}`} x={s.x - 4} y={s.y - 3} width={s.w + 8} height={s.h + 6} rx={6} fill="black" style={{ fillOpacity: SEAT_HOLE[s.light], transition: ease && `fill-opacity ${ease}` }} />)}
          </mask>
          <rect width={w} height={h} fill="var(--page)" fillOpacity={VEIL} mask="url(#about-veil)" />
        </svg>
      )}
      {lit.map(s => (
        <div key={`s${s.seat}`} data-spot-seat={s.seat} data-light={s.light} className="absolute rounded-md"
          style={{ left: s.x - 3, top: s.y - 2, width: s.w + 6, height: s.h + 4, ...SEAT_RING[s.light], transition: ease && `box-shadow ${ease}, background-color ${ease}` }} />
      ))}
      {shown.map((m, i) => (
        <div
          key={i}
          data-mark={m.n}
          data-mark-part={m.part}
          className={`absolute rounded-md ${reduce ? '' : 'transition-[left,top,width,height,opacity] duration-300'}`}
          style={m.lamp ? { left: m.x - 3, top: m.y - 3, width: m.w + 6, height: m.h + 6, ...SEAT_RING.spot, transitionTimingFunction: EASE }
            : !m.ring
            ? { left: m.x + 2, top: m.y + 2, width: m.w - 4, height: m.h - 4, boxShadow: `inset 0 0 0 1.5px ${BLUE}`, background: 'rgba(35, 131, 226, 0.06)', transitionTimingFunction: EASE }
            : m.strong ? { left: m.x - 3, top: m.y - 1, width: m.w + 6, height: m.h + 2, boxShadow: `0 0 0 2.5px ${BLUE}, 0 0 0 6px rgba(35, 131, 226, 0.25)`, background: 'rgba(35, 131, 226, 0.1)', transitionTimingFunction: EASE }
            : m.tight ? { left: m.x - 2, top: m.y + 0.5, width: m.w + 4, height: m.h - 1, boxShadow: `0 0 0 1.5px ${BLUE}, 0 0 0 3px rgba(35, 131, 226, 0.15)`, transitionTimingFunction: EASE }
            : { left: m.x - 4, top: m.y - 4, width: m.w + 8, height: m.h + 8, boxShadow: `0 0 0 2px ${BLUE}, 0 0 0 6px rgba(35, 131, 226, 0.15)`, transitionTimingFunction: EASE }}
        >
          {m.n !== '' && <span className="absolute -left-3 -top-3 grid place-items-center h-6 min-w-6 px-s1 rounded-full text-body font-bold tabular-nums text-white whitespace-nowrap" style={{ background: BLUE }}>{m.n}</span>}
        </div>
      ))}
    </div>
  );
}
