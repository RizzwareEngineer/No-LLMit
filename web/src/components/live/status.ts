import type { Connection } from '@/lib/useGameState';
import type { TableNoticePayload, UsagePayload } from '@/lib/contract';
import { grouped, stakesText } from '@/lib/format';
import type { LiveTable } from '@/lib/stats';
import type { TableView } from '@/lib/stream';
import { byStakesThenDepth } from '@/lib/tables';

export type Usage = { usage: UsagePayload | null; error: boolean };
export type Status = { lost: boolean; known: boolean; handKnown: boolean; noHand: boolean; live: boolean; label: string; watching: number | undefined };

export const noticeLabel = ({ kind }: TableNoticePayload) => (kind === 'closed' ? 'Closed' : 'Paused');
const labelOf = (lost: boolean, { notice }: TableView) => (lost ? 'Offline' : notice ? noticeLabel(notice) : 'Live');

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

export function statsTablesOf(tables: readonly TableView[]): LiveTable[] {
  return tables.flatMap(({ key, off, gameState }) => (gameState?.stakes.bigBlind
    ? [{ key, label: stakesText(gameState.stakes.smallBlind, gameState.stakes.bigBlind), ...(off ? { off } : {}) }]
    : [])).sort((a, b) => byStakesThenDepth(a.key, b.key));
}
