import { expect, test } from 'vitest';
import type { TableNoticePayload, UsagePayload } from '@/lib/contract';
import { EMPTY_TABLE, type TableView } from '@/lib/stream';
import { type Usage, stakesOf, statsTablesOf, statusOf } from './status';

const stateOf = (handNumber: number, smallBlind = 5, bigBlind = 10) => ({ handNumber, stakes: { smallBlind, bigBlind } }) as TableView['gameState'];
const table = (more: Partial<TableView> = {}): TableView => ({ ...EMPTY_TABLE, gameState: stateOf(12), ...more });
const closed = { kind: 'closed', message: '' } as TableNoticePayload, paused = { kind: 'paused', message: '' } as unknown as TableNoticePayload;
const usage: Usage = { usage: { table: { spectators: 3 } } as UsagePayload, error: false };
const loading: Usage = { usage: null, error: false }, failed: Usage = { ...usage, error: true };

test('a running table is live with its hand and its watchers, and nothing is known before the usage answers or fails', () => {
  expect(statusOf('open', table(), usage)).toEqual({ lost: false, known: true, handKnown: true, noHand: false, live: true, label: 'Live', watching: 3 });
  expect(statusOf('open', table(), loading)).toMatchObject({ known: false, handKnown: false, watching: undefined });
  expect(statusOf('open', table(), failed)).toMatchObject({ known: true, handKnown: true, watching: undefined });
  expect(statusOf('connecting', EMPTY_TABLE, usage)).toMatchObject({ lost: false, known: false, live: false, label: 'Live' });
});

test('a closed or paused table says so, and shows no hand before its first one', () => {
  expect(statusOf('open', table({ notice: closed }), usage)).toMatchObject({ live: false, label: 'Closed', handKnown: true, noHand: false });
  expect(statusOf('open', table({ notice: paused, gameState: stateOf(0) }), usage)).toMatchObject({ label: 'Paused', handKnown: false, noHand: true });
});

test('a lost connection is offline whatever the table says, also before anything has arrived', () => {
  for (const connection of ['down', 'gave_up'] as const) {
    expect(statusOf(connection, table({ notice: closed }), usage)).toMatchObject({ lost: true, known: true, live: false, label: 'Offline' });
    expect(statusOf(connection, EMPTY_TABLE, loading)).toMatchObject({ lost: true, known: true, handKnown: false, noHand: false });
  }
});

test('the stakes read 5/10 until a table arrives', () => {
  expect(stakesOf(EMPTY_TABLE)).toEqual({ smallBlind: 5, bigBlind: 10 });
  expect(stakesOf(table({ gameState: stateOf(1, 1, 2) }))).toEqual({ smallBlind: 1, bigBlind: 2 });
});

test('the statistics list the tables by stakes, mark one that does not run and leave out one without stakes', () => {
  expect(statsTablesOf([
    { ...table({ gameState: stateOf(1, 25, 50), off: true }), key: '25-50-200bb' },
    { ...EMPTY_TABLE, key: '2-4-200bb' },
    { ...table(), key: '5-10-200bb' },
  ])).toEqual([{ key: '5-10-200bb', label: '5/10' }, { key: '25-50-200bb', label: '25/50', off: true }]);
});
