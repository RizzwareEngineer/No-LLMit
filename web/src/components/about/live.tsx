'use client';

import { createContext, useContext, useMemo, useRef, useState } from 'react';
import { EMPTY_LOG, logDecisions, type DataLog } from '@/lib/aboutData';
import { useReducedMotion } from 'motion/react';
import PokerTable, { type PokerTableProps } from '@/components/PokerTable';
import { Caption } from '@/components/ReasoningPanel';
import Fit from '@/components/Fit';
import { useGameState } from '@/hooks/useGameState';
import { useLayout } from '@/lib/layout';
import { useSettle } from '@/lib/settle';
import { TABLE_W } from '@/lib/sizes';
import type { StatsResponse } from '@/lib/stats';
import type { TableView } from '@/lib/stream';
import { tableProps } from '@/lib/tableProps';
import { BLUE, EASE } from '@/lib/tokens';

type Game = ReturnType<typeof useGameState> & { table: TableView };
type LiveValue = Game & { tableKey: string | null; log: DataLog; wake?: number };
export const LiveCtx = createContext<LiveValue | null>(null);
export const useLive = () => useContext(LiveCtx)!;

export function useLiveValue(g: Game, tableKey: string | null): LiveValue {
  const [held, setLog] = useState(EMPTY_LOG);
  const log = logDecisions(held, g.tables);
  if (log !== held) setLog(log);
  return useMemo(() => ({ ...g, tableKey, log }), [g, tableKey, log]);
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

export type Mark = { sel: string; part: string; look: 'part' | 'spot' };
type LiveTableProps = {
  table: TableView; view: string | null; stats?: StatsResponse | null; epoch?: number; wake?: number; quiet?: boolean;
  status: React.ReactNode; under?: React.ReactNode; marks?: Mark[]; dim?: boolean; lit?: number[]; layer?: number;
};
const QUIET = { currentPlayerIdx: -1, thinkingPlayerIdx: undefined, clock: null } satisfies Partial<PokerTableProps>;

export function LiveTable({ table, view, stats, epoch, wake, quiet = false, status, under, marks = [], dim = false, lit = [], layer }: LiveTableProps) {
  const mounted = useLayout();
  const drawn = useMemo(() => tableProps(table), [table]);
  const seatStats = useMemo(() => (stats ? Object.fromEntries(stats.models.map(m => [m.name, m])) : undefined), [stats]);
  const { display: d, handNumber, players } = drawn;
  const poker = <PokerTable key={wake} {...drawn} {...(quiet ? QUIET : null)} stats={seatStats} view={view} surface="about" epoch={epoch} />;
  const box = useRef<HTMLDivElement>(null);
  return (
    <div ref={box} data-live-table className={`relative ${mounted === 'desk' ? 'h-full flex flex-col' : ''}`} style={{ '--oval-h': '460px', '--phone-slack': '0px' } as React.CSSProperties}>
      {status}
      {mounted === 'desk' ? <div className="flex-1 min-h-0 flex flex-col justify-center"><Fit w={TABLE_W}>{poker}</Fit></div>
        : mounted === 'phone' ? poker : <div className="aspect-[1000/642] max-md:h-[460px]" />}
      <div className="mt-s3 shrink-0">{under ?? <Caption displayState={d} blank={players.length === 0} turnKey={d ? `${handNumber}:${d.turn}` : ''} pace={table.gameState?.pace} />}</div>
      <Marks key={layer} box={box} marks={marks} dim={dim} lit={lit} />
    </div>
  );
}

type Box = { x: number; y: number; w: number; h: number };
type Drawn = Box & Pick<Mark, 'part' | 'look'>;
type SeatBox = Box & { seat: number };
const VEIL = 0.6;
const SEAT_RING: React.CSSProperties = { boxShadow: `0 0 0 1.5px ${BLUE}, 0 0 0 3px rgba(35, 131, 226, 0.15)` };
const LOOKS: Record<Mark['look'], (b: Box) => React.CSSProperties> = {
  spot: b => ({ left: b.x - 3, top: b.y - 3, width: b.w + 6, height: b.h + 6, boxShadow: `0 0 0 2.5px ${BLUE}, 0 0 24px 8px rgba(35, 131, 226, 0.45)`, background: 'rgba(35, 131, 226, 0.1)' }),
  part: b => ({ left: b.x - 3, top: b.y - 1, width: b.w + 6, height: b.h + 2, boxShadow: `0 0 0 2.5px ${BLUE}, 0 0 0 6px rgba(35, 131, 226, 0.25)`, background: 'rgba(35, 131, 226, 0.1)' }),
};
const seatSel = (i: number) => `[data-seat="${i}"] [data-lod-logo], [data-seat="${i}"] [data-seat-top] [data-lod-text] > :first-child`;
const union = (rs: DOMRect[]): DOMRect | null => {
  if (!rs.length) return null;
  const l = Math.min(...rs.map(r => r.left)), t = Math.min(...rs.map(r => r.top)), r = Math.max(...rs.map(x => x.right)), b = Math.max(...rs.map(x => x.bottom));
  return new DOMRect(l, t, r - l, b - t);
};

function Marks({ box, marks, dim, lit }: { box: React.RefObject<HTMLDivElement | null>; marks: Mark[]; dim: boolean; lit: number[] }) {
  const reduce = useReducedMotion();
  const [at, setAt] = useState<Drawn[]>([]);
  const [seatsAt, setSeatsAt] = useState<SeatBox[]>([]);
  const [{ w, h }, setSize] = useState({ w: 0, h: 0 });
  const key = `${marks.map(m => `${m.sel}:${m.look}:${m.part}`).join('|')}#${lit.join(',')}`;
  const last = useRef('');
  useSettle(box, () => {
    const el = box.current, b = el?.getBoundingClientRect();
    if (!el || !b) return false;
    const z = el.offsetWidth ? b.width / el.offsetWidth : 1;
    const drawn = (sel: string) => [...el.querySelectorAll(sel)].map(e => e.getBoundingClientRect()).filter(r => r.width > 0 && r.height > 0);
    const local = (r: DOMRect): Box => ({ x: (r.left - b.left) / z, y: (r.top - b.top) / z, w: r.width / z, h: r.height / z });
    const next = marks.flatMap(({ sel, part, look }) => drawn(sel).map(r => ({ part, look, ...local(r) })));
    const nextSeats = lit.flatMap(seat => {
      const r = union(drawn(seatSel(seat)));
      return r ? [{ seat, ...local(r) }] : [];
    });
    const bw = el.offsetWidth, bh = el.offsetHeight, text = `${JSON.stringify(next)}${JSON.stringify(nextSeats)}${bw}x${bh}#${key}`;
    if (text === last.current) return false;
    last.current = text;
    setAt(prev => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    setSeatsAt(prev => (JSON.stringify(prev) === JSON.stringify(nextSeats) ? prev : nextSeats));
    setSize(prev => (prev.w === bw && prev.h === bh ? prev : { w: bw, h: bh }));
    return true;
  }, marks.length > 0 || lit.length > 0);
  const shown = marks.length ? at : [];
  const seats = lit.length ? seatsAt : [];
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-30">
      {(dim || seats.length > 0) && w > 0 && (
        <svg width={w} height={h} className="absolute inset-0">
          <mask id="about-veil">
            <rect width={w} height={h} fill="white" />
            {shown.map((m, i) => <rect key={`m${i}`} x={m.x - 4} y={m.y - 4} width={m.w + 8} height={m.h + 8} rx={6} fill="black" />)}
            {seats.map(s => <rect key={`s${s.seat}`} x={s.x - 4} y={s.y - 3} width={s.w + 8} height={s.h + 6} rx={6} fill="black" />)}
          </mask>
          <rect width={w} height={h} fill="var(--page)" fillOpacity={VEIL} mask="url(#about-veil)" />
        </svg>
      )}
      {seats.map(s => (
        <div key={`s${s.seat}`} data-spot-seat={s.seat} className="absolute rounded-md" style={{ left: s.x - 3, top: s.y - 2, width: s.w + 6, height: s.h + 4, ...SEAT_RING }} />
      ))}
      {shown.map((m, i) => (
        <div key={i} data-mark-part={m.part} className={`absolute rounded-md ${reduce ? '' : 'transition-[left,top,width,height,opacity] duration-300'}`}
          style={{ ...LOOKS[m.look](m), transitionTimingFunction: EASE }} />
      ))}
    </div>
  );
}
