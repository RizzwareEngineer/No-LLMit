'use client';

import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import PokerTable from '@/components/PokerTable';
import { Caption } from '@/components/ReasoningPanel';
import Fit from '@/components/Fit';
import { useGameState } from '@/hooks/useGameState';
import { useLayout } from '@/lib/tableSwitches';
import { BLUE } from '@/lib/stats';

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

export function LiveTable({ marks = [], caption = true, className = '', status, dim = false }: { marks?: Mark[]; caption?: boolean; className?: string; status?: React.ReactNode; dim?: boolean }) {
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
  return (
    <div ref={box} data-live-table className={`relative ${className}`} style={{ '--oval-h': '460px', '--phone-slack': '0px' } as React.CSSProperties}>
      {status}
      {mounted === 'desk' ? <Fit w={1000}>{table}</Fit> : mounted === 'phone' ? table : <div className="aspect-[1000/642] max-md:h-[460px]" />}
      {caption && <div className="mt-3"><Caption displayState={d} blank={players.length === 0} turnKey={d ? `${handNumber}:${d.turn}` : ''} /></div>}
      <Marks box={box} marks={marks} dim={dim} />
    </div>
  );
}

function Marks({ box, marks, dim }: { box: React.RefObject<HTMLDivElement | null>; marks: Mark[]; dim: boolean }) {
  const reduce = useReducedMotion();
  const [at, setAt] = useState<{ n: Mark['n']; part?: string; strong?: boolean; ring: boolean; tight: boolean; x: number; y: number; w: number; h: number }[]>([]);
  const [{ w, h }, setSize] = useState({ w: 0, h: 0 });
  const key = marks.map(m => `${m.n}:${m.sel}:${m.all ? 1 : 0}:${m.look ?? ''}:${m.part ?? ''}:${m.strong ? 1 : 0}`).join('|');
  useLayoutEffect(() => {
    if (!marks.length) return;
    let raf = 0;
    const tick = () => {
      const b = box.current?.getBoundingClientRect(), z = b && box.current!.offsetWidth ? b.width / box.current!.offsetWidth : 1;
      if (b) {
        const next = marks.flatMap(m => {
          const ring = m.look ? m.look !== 'tint' : m.n !== '', tight = m.look === 'tight';
          const drawn = (x?: DOMRect) => !!x && x.width > 0 && x.height > 0;
          const rs = m.all
            ? m.sel.split(' || ').map(q => [...box.current!.querySelectorAll(q)].map(e => e.getBoundingClientRect()).filter(drawn)).find(x => x.length) ?? []
            : [m.sel.split(' || ').map(q => box.current!.querySelector(q)?.getBoundingClientRect()).find(drawn)].filter(drawn);
          return rs.map(r => ({ n: m.n, part: m.part, strong: m.strong, ring, tight, x: (r!.left - b.left) / z, y: (r!.top - b.top) / z, w: r!.width / z, h: r!.height / z }));
        });
        setAt(prev => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
        const bw = box.current!.offsetWidth, bh = box.current!.offsetHeight;
        setSize(prev => (prev.w === bw && prev.h === bh ? prev : { w: bw, h: bh }));
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const shown = marks.length ? at : [];
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-30">
      {dim && w > 0 && (
        <svg data-veil width={w} height={h} className="absolute inset-0">
          <mask id="about-veil">
            <rect width={w} height={h} fill="white" />
            {shown.map((m, i) => <rect key={i} x={m.x - 4} y={m.y - 4} width={m.w + 8} height={m.h + 8} rx={6} fill="black" />)}
          </mask>
          <rect width={w} height={h} fill="var(--page)" fillOpacity={0.65} mask="url(#about-veil)" />
        </svg>
      )}
      {shown.map((m, i) => (
        <div
          key={i}
          data-mark={m.n}
          data-mark-part={m.part}
          data-mark-strong={m.strong || undefined}
          className={`absolute rounded-md ${reduce ? '' : 'transition-[left,top,width,height,opacity] duration-300'}`}
          style={!m.ring
            ? { left: m.x + 2, top: m.y + 2, width: m.w - 4, height: m.h - 4, boxShadow: `inset 0 0 0 1.5px ${BLUE}`, background: 'rgba(35, 131, 226, 0.06)', transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)' }
            : m.strong ? { left: m.x - 3, top: m.y - 1, width: m.w + 6, height: m.h + 2, boxShadow: `0 0 0 2.5px ${BLUE}, 0 0 0 6px rgba(35, 131, 226, 0.25)`, background: 'rgba(35, 131, 226, 0.1)', transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)' }
            : m.tight ? { left: m.x - 2, top: m.y + 0.5, width: m.w + 4, height: m.h - 1, boxShadow: `0 0 0 1.5px ${BLUE}, 0 0 0 3px rgba(35, 131, 226, 0.15)`, transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)' }
            : { left: m.x - 4, top: m.y - 4, width: m.w + 8, height: m.h + 8, boxShadow: `0 0 0 2px ${BLUE}, 0 0 0 6px rgba(35, 131, 226, 0.15)`, transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)' }}
        >
          {m.n !== '' && <span className="absolute -left-3 -top-3 grid place-items-center h-6 min-w-6 px-1.5 rounded-full text-body font-bold tabular-nums text-white whitespace-nowrap" style={{ background: BLUE }}>{m.n}</span>}
        </div>
      ))}
    </div>
  );
}
