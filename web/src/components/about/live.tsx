'use client';

import { createContext, useContext, useMemo, useRef, useState } from 'react';
import { heldAfter } from './hold';
import { EMPTY_LOG, logDecisions, type DataLog } from './log';
import PokerTable from '@/components/table/PokerTable';
import { Caption } from '@/components/table/ReasoningPanel';
import Fit from './Fit';
import { Marks } from './marks';
import type { TableMarks } from './highlight';
import { useGameState } from '@/lib/useGameState';
import { useLayout } from '@/lib/layout';
import { TABLE_W } from '@/lib/tableSizes';
import type { TableView } from '@/lib/stream';
import { turnKeyOf } from '@/components/table/reasoning';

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
  const [was, setHeld] = useState({ shown: live, on, wake: 0 });
  const held = heldAfter(was, live, on), { shown, wake } = held;
  if (held !== was) setHeld(held);
  const value = useMemo(() => (shown ? { ...shown, wake } : null), [shown, wake]);
  return <LiveCtx.Provider value={value}>{children}</LiveCtx.Provider>;
}

type LiveTableProps = {
  live: Pick<LiveValue, 'table' | 'tableKey' | 'wake'> & Partial<Pick<LiveValue, 'stats' | 'epoch'>>;
  status: React.ReactNode; under?: React.ReactNode; quiet?: boolean; marks?: TableMarks;
};

export function LiveTable({ live: { table, tableKey, wake, stats, epoch }, status, under, quiet, marks }: LiveTableProps) {
  const mounted = useLayout();
  const poker = <PokerTable key={wake} table={table} stats={stats} view={tableKey} epoch={epoch} surface="about" quiet={quiet} />;
  const box = useRef<HTMLDivElement>(null);
  return (
    <div ref={box} data-live-table className={`relative ${mounted === 'desk' ? 'h-full flex flex-col' : ''}`} style={{ '--oval-h': '460px', '--phone-slack': '0px' } as React.CSSProperties}>
      {status}
      {mounted === 'desk' ? <div className="flex-1 min-h-0 flex flex-col justify-center"><Fit w={TABLE_W}>{poker}</Fit></div>
        : mounted === 'phone' ? poker : <div className="aspect-[1000/642] max-md:h-[460px]" />}
      <div className="mt-s3 shrink-0">{under ?? <Caption displayState={table.display} blank={!table.gameState?.players.length} turnKey={turnKeyOf(table)} pace={table.gameState?.pace} />}</div>
      {marks && <Marks key={marks.step} box={box} {...marks} />}
    </div>
  );
}
