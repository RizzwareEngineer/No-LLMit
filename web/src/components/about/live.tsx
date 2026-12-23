'use client';

import { createContext, useContext, useMemo, useRef, useState } from 'react';
import { EMPTY_LOG, logDecisions, type DataLog } from '@/lib/aboutData';
import PokerTable, { type PokerTableProps } from '@/components/PokerTable';
import { Caption } from '@/components/ReasoningPanel';
import Fit from '@/components/Fit';
import { Marks } from '@/components/about/marks';
import type { TableMarks } from '@/components/about/highlight';
import { useGameState } from '@/hooks/useGameState';
import { useLayout } from '@/lib/layout';
import { TABLE_W } from '@/lib/sizes';
import type { TableView } from '@/lib/stream';
import { tableProps } from '@/lib/tableProps';

type Game = ReturnType<typeof useGameState> & { table: TableView };
export type LiveValue = Game & { tableKey: string | null; log: DataLog; wake?: number };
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

type LiveTableProps = {
  live: Pick<LiveValue, 'table' | 'tableKey' | 'wake'> & Partial<Pick<LiveValue, 'stats' | 'epoch'>>;
  status: React.ReactNode; under?: React.ReactNode; quiet?: boolean; marks?: TableMarks;
};
const QUIET = { currentPlayerIdx: -1, thinkingPlayerIdx: undefined, clock: null } satisfies Partial<PokerTableProps>;

export function LiveTable({ live: { table, tableKey, wake, stats, epoch }, status, under, quiet = false, marks }: LiveTableProps) {
  const mounted = useLayout();
  const drawn = useMemo(() => tableProps(table), [table]);
  const seatStats = useMemo(() => (stats ? Object.fromEntries(stats.models.map(m => [m.name, m])) : undefined), [stats]);
  const { display: d, handNumber, players } = drawn;
  const poker = <PokerTable key={wake} {...drawn} {...(quiet ? QUIET : null)} stats={seatStats} view={tableKey} surface="about" epoch={epoch} />;
  const box = useRef<HTMLDivElement>(null);
  return (
    <div ref={box} data-live-table className={`relative ${mounted === 'desk' ? 'h-full flex flex-col' : ''}`} style={{ '--oval-h': '460px', '--phone-slack': '0px' } as React.CSSProperties}>
      {status}
      {mounted === 'desk' ? <div className="flex-1 min-h-0 flex flex-col justify-center"><Fit w={TABLE_W}>{poker}</Fit></div>
        : mounted === 'phone' ? poker : <div className="aspect-[1000/642] max-md:h-[460px]" />}
      <div className="mt-s3 shrink-0">{under ?? <Caption displayState={d} blank={players.length === 0} turnKey={d ? `${handNumber}:${d.turn}` : ''} pace={table.gameState?.pace} />}</div>
      {marks && <Marks key={marks.step} box={box} {...marks} />}
    </div>
  );
}
