import type { Connection } from '@/lib/useGameState';
import type { UsagePayload } from '@/lib/contract';
import { grouped, stakesText } from '@/lib/format';
import type { LiveTable } from '@/lib/stats';
import type { TableView } from '@/lib/stream';
import { byStakesThenDepth } from '@/components/overview/tableGrid';
import type { KeyedTable } from '@/lib/tables';

export type Usage = { usage: UsagePayload | null; error: boolean };
export type Status = { lost: boolean; known: boolean; handKnown: boolean; noHand: boolean; live: boolean; label: string; watching: number | undefined };

const labelOf = (lost: boolean, { notice }: TableView) => {
  if (lost) return 'Offline';
  if (!notice) return 'Live';
  return notice.kind === 'closed' ? 'Closed' : 'Paused';
};

export function statusOf(connection: Connection, table: TableView, { usage, error }: Usage): Status {
  const lost = connection === 'down' || connection === 'gave_up';
  const known = lost || (!!table.gameState && (!!usage || error));
  const handKnown = known && (table.gameState?.handNumber ?? 0) > 0;
  return {
    lost,
    known,
    handKnown,
    noHand: known && !!table.notice && !handKnown,
    live: connection === 'open' && !table.notice,
    label: labelOf(lost, table),
    watching: error ? undefined : usage?.table?.spectators,
  };
}

export const watchingText = (watching: number) => `${grouped(watching)} watching`;

const FIRST_STAKES = { smallBlind: 5, bigBlind: 10 };
export const stakesOf = ({ gameState }: TableView) => gameState?.stakes ?? FIRST_STAKES;

export function statsTablesOf(tables: readonly KeyedTable[]): LiveTable[] {
  return tables.flatMap(({ key, off, gameState }) => (gameState?.stakes.bigBlind
    ? [{ key, label: stakesText(gameState.stakes.smallBlind, gameState.stakes.bigBlind), ...(off ? { off } : {}) }]
    : [])).sort((a, b) => byStakesThenDepth(a.key, b.key));
}
