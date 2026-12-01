'use client';

import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import PokerTable from '@/components/PokerTable';
import { Caption } from '@/components/ReasoningPanel';
import Fit from '@/components/Fit';
import { useGameState } from '@/hooks/useGameState';
import { useLayout } from '@/lib/tableSwitches';
import { BLUE } from '@/lib/stats';
import { NO_SPOT, seatLight, type SeatLight, type Spot } from '@/lib/aboutSpot';
import { intersectingNow } from '@/lib/visible';

type Game = ReturnType<typeof useGameState>;
export type LiveValue = Game & { actor: number; tableKey: string | null };
export const LiveCtx = createContext<LiveValue | null>(null);
export const useLive = () => useContext(LiveCtx)!;

export function liveValueOf(g: Game, tableKey: string | null): LiveValue {
  const actor = g.displayState?.playerIdx ?? g.gameState?.currentPlayerIdx ?? -1;
  return { ...g, actor, tableKey };
}

export function LiveProvider({ children }: { children: React.ReactNode }) {
  const g = useGameState(null);
  const key = g.tables.find(t => t.gameState === g.gameState)?.key ?? null;
  const value = useMemo(() => liveValueOf(g, key), [g, key]);
  return <LiveCtx.Provider value={value}>{children}</LiveCtx.Provider>;
}

export type Mark = { n: number | string; sel: string; all?: boolean; look?: 'ring' | 'tint' | 'tight'; part?: string; strong?: boolean };

export function LiveTable({ marks = [], caption = true, className = '', status, dim = false, spot = NO_SPOT, fill = false }: { marks?: Mark[]; caption?: boolean; className?: string; status?: React.ReactNode; dim?: boolean; spot?: Spot; fill?: boolean }) {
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
      players={players}
      currentPlayerIdx={g.actor}
      communityCards={gs?.communityCards ?? []}
      pot={gs?.pot ?? 0}
      winnersByIdx={winnersByIdx}
      nextDealAt={street === 'complete' ? g.dealAt : null}
      thinkingPlayerIdx={onClock ? d.playerIdx : undefined}
      buttonDetermination={g.buttonDetermination}
      notice={g.tableNotice}
      street={street}
      handNumber={handNumber}
      stats={seatStats}
      display={d}
      clock={onClock ? g.clock : null}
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
      {caption && <div className="mt-3 shrink-0"><Caption displayState={d} blank={players.length === 0} turnKey={d ? `${handNumber}:${d.turn}` : ''} /></div>}
      <Marks box={box} marks={marks} dim={dim} spot={spot} />
    </div>
  );
}

type Box = { x: number; y: number; w: number; h: number };
type Drawn = Box & { n: Mark['n']; part?: string; strong?: boolean; ring: boolean; tight: boolean };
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
  const [inView, setInView] = useState(true);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver(es => setInView(intersectingNow(es)));
    io.observe(el);
    return () => io.disconnect();
  }, [box]);
  useLayoutEffect(() => {
    if (!on || !inView) return;
    let raf = 0;
    const tick = () => {
      const el = box.current, b = el?.getBoundingClientRect(), z = b && el!.offsetWidth ? b.width / el!.offsetWidth : 1;
      if (el && b) {
        const drawn = (x?: DOMRect | null): x is DOMRect => !!x && x.width > 0 && x.height > 0;
        const local = (r: DOMRect): Box => ({ x: (r.left - b.left) / z, y: (r.top - b.top) / z, w: r.width / z, h: r.height / z });
        const next = marks.flatMap(m => {
          const ring = m.look ? m.look !== 'tint' : m.n !== '', tight = m.look === 'tight';
          const rs = m.all
            ? m.sel.split(' || ').map(q => [...el.querySelectorAll(q)].map(e => e.getBoundingClientRect()).filter(drawn)).find(x => x.length) ?? []
            : [m.sel.split(' || ').map(q => el.querySelector(q)?.getBoundingClientRect()).find(drawn)].filter(drawn);
          return rs.map(r => ({ n: m.n, part: m.part, strong: m.strong, ring, tight, ...local(r) }));
        });
        const lit = spot.lit.flatMap(i => {
          const r = union(seatSel(i).flatMap(q => [...el.querySelectorAll(q)].map(e => e.getBoundingClientRect()).filter(drawn)));
          const light = seatLight(spot, i);
          return r && light ? [{ seat: i, light, ...local(r) }] : [];
        });
        setAt(prev => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
        setSeats(prev => (JSON.stringify(prev) === JSON.stringify(lit) ? prev : lit));
        const bw = el.offsetWidth, bh = el.offsetHeight;
        setSize(prev => (prev.w === bw && prev.h === bh ? prev : { w: bw, h: bh }));
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, inView]);
  const shown = marks.length ? at : [];
  const lit = spot.lit.length ? seats : [];
  const ease = reduce ? undefined : `300ms ${EASE}`;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-30" data-spot={spot.on ?? undefined} data-spot-lit={spot.lit.length ? spot.lit.join(' ') : undefined}>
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
          data-mark-strong={m.strong || undefined}
          className={`absolute rounded-md ${reduce ? '' : 'transition-[left,top,width,height,opacity] duration-300'}`}
          style={!m.ring
            ? { left: m.x + 2, top: m.y + 2, width: m.w - 4, height: m.h - 4, boxShadow: `inset 0 0 0 1.5px ${BLUE}`, background: 'rgba(35, 131, 226, 0.06)', transitionTimingFunction: EASE }
            : m.strong ? { left: m.x - 3, top: m.y - 1, width: m.w + 6, height: m.h + 2, boxShadow: `0 0 0 2.5px ${BLUE}, 0 0 0 6px rgba(35, 131, 226, 0.25)`, background: 'rgba(35, 131, 226, 0.1)', transitionTimingFunction: EASE }
            : m.tight ? { left: m.x - 2, top: m.y + 0.5, width: m.w + 4, height: m.h - 1, boxShadow: `0 0 0 1.5px ${BLUE}, 0 0 0 3px rgba(35, 131, 226, 0.15)`, transitionTimingFunction: EASE }
            : { left: m.x - 4, top: m.y - 4, width: m.w + 8, height: m.h + 8, boxShadow: `0 0 0 2px ${BLUE}, 0 0 0 6px rgba(35, 131, 226, 0.15)`, transitionTimingFunction: EASE }}
        >
          {m.n !== '' && <span className="absolute -left-3 -top-3 grid place-items-center h-6 min-w-6 px-1.5 rounded-full text-body font-bold tabular-nums text-white whitespace-nowrap" style={{ background: BLUE }}>{m.n}</span>}
        </div>
      ))}
    </div>
  );
}
