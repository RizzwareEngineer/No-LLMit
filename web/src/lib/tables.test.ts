import { describe, expect, it } from 'vitest';
import type { GameState, ServerMessage } from './api';
import { EMPTY_TABLE as EMPTY, applyMessage, tableFor } from './stream';
import { DEFAULT_TABLE, defaultTableOf } from './tableSwitches';
import { byStakesThenDepth, gridOf, neighbourKey, placeOf, sortKeys, specOfKey } from './tableGrid';
import { SUPPORTED_TABLES } from './tableSet';
import { STEP, keyedTables } from './tables';

const stateOf = (smallBlind: number, bigBlind: number, more: Partial<GameState> = {}) => ({ handNumber: 1, players: [], stakes: { smallBlind, bigBlind }, ...more }) as unknown as GameState;
const LINEUP: [string, number, number, number][] = [['1-2-100bb', 1, 2, 200], ['5-10-200bb', 5, 10, 2000], ['25-50-500bb', 25, 50, 25000], ['50-100-100bb', 50, 100, 10000]];
const snapshotOf = (lineup: typeof LINEUP): ServerMessage => ({
  seq: 1, type: 'snapshot',
  payload: { tables: Object.fromEntries(lineup.map(([key, sb, bb, start]) => [key, { startingStack: start, state: stateOf(sb, bb), turn: null, turnApplied: false, notice: null, buttonCards: [], buttonWinner: null }])) },
}) as ServerMessage;

describe('the order of tables', () => {
  it("keeps the stream's order as the snapshot lists them", () => {
    const tables = keyedTables(applyMessage({}, snapshotOf(LINEUP), 0));
    expect(tables.map(t => t.key)).toEqual(['1-2-100bb', '5-10-200bb', '25-50-500bb', '50-100-100bb']);
  });

  it('keeps that order however the snapshot happens to list them, never sorting by key', () => {
    const shuffled = [LINEUP[2], LINEUP[0], LINEUP[3], LINEUP[1]];
    expect(keyedTables(applyMessage({}, snapshotOf(shuffled), 0)).map(t => t.key)).toEqual(['25-50-500bb', '1-2-100bb', '50-100-100bb', '5-10-200bb']);
  });

  it('keeps the same keyed object for a table the stream left unchanged, and a new one for a table it changed', () => {
    let t = applyMessage({}, snapshotOf(LINEUP), 0);
    const first = keyedTables(t);
    t = applyMessage(t, { seq: 2, table: '25-50-500bb', type: 'table_notice', payload: { kind: 'cap', message: 'x' } } as ServerMessage, 0);
    const second = keyedTables(t);
    expect(second[0]).toBe(first[0]);
    expect(second[2]).not.toBe(first[2]);
    expect(second[2]).toMatchObject({ key: '25-50-500bb', notice: { kind: 'cap', message: 'x' } });
  });
});

describe('the default table', () => {
  const tables = keyedTables(applyMessage({}, snapshotOf(LINEUP), 0));

  it('is 5-10-200bb', () => {
    expect(DEFAULT_TABLE).toBe('5-10-200bb');
    expect(defaultTableOf(['1-2-100bb', '5-10-200bb', '25-50-500bb'])).toBe('5-10-200bb');
  });

  it("falls back to the engine's first table when it runs no 5-10-200bb, and to none without tables", () => {
    expect(defaultTableOf(['25-50-500bb', '1-2-100bb'])).toBe('25-50-500bb');
    expect(defaultTableOf([])).toBeNull();
  });

  it('is the focused key when the stream has it', () => {
    expect(tableFor(tables, '25-50-500bb', DEFAULT_TABLE)?.key).toBe('25-50-500bb');
    expect(tableFor(tables, '1-2-100bb', DEFAULT_TABLE)?.key).toBe('1-2-100bb');
  });

  it('is the default key with no focus, else the first table', () => {
    expect(tableFor(tables, null, DEFAULT_TABLE)?.key).toBe('5-10-200bb');
    expect(tableFor(tables, null, '100-200-100bb')?.key).toBe('1-2-100bb');
    expect(tableFor([], null, DEFAULT_TABLE)).toBeNull();
  });

  it("is none for a focused key the stream does not have yet, never another table's numbers", () => {
    expect(tableFor(tables, '2-4-100bb', DEFAULT_TABLE)).toBeNull();
  });

  it('is the newest state of the table in focus', () => {
    const t = (key: string, hand: number) => ({ ...EMPTY, key, gameState: { handNumber: hand } as GameState });
    const all = [t('1-2-100bb', 3), t('5-10-200bb', 7)];
    const after = all.map(x => (x.key === '1-2-100bb' ? { ...x, gameState: { handNumber: 4 } as GameState } : x));
    expect(tableFor(after, '1-2-100bb', DEFAULT_TABLE)?.gameState?.handNumber).toBe(4);
  });
});

describe("the overview's order", () => {
  const PRIORITY = SUPPORTED_TABLES.map(t => t.key);

  it('reads a key as its stakes and depth, and nothing else', () => {
    expect(specOfKey('5-10-200bb')).toEqual({ smallBlind: 5, bigBlind: 10, depth: 200 });
    expect(specOfKey('5-10')).toBeNull();
    expect(specOfKey('x5-10-200bb')).toBeNull();
  });

  it("is the owner's example for ten tables: by stakes, then depth", () => {
    expect(sortKeys(PRIORITY.slice(0, 10))).toEqual(['1-2-100bb', '1-2-200bb', '1-2-500bb', '5-10-100bb', '5-10-200bb', '5-10-500bb',
      '25-50-100bb', '25-50-200bb', '100-200-100bb', '100-200-200bb']);
  });

  it('sorts the stakes before the depth, the big blind before the small, and an unknown key last', () => {
    expect(sortKeys(['5-10-100bb', '1-2-1000bb'])).toEqual(['1-2-1000bb', '5-10-100bb']);
    expect(sortKeys(['2-10-100bb', '5-10-100bb', '1-10-500bb'])).toEqual(['1-10-500bb', '2-10-100bb', '5-10-100bb']);
    expect(sortKeys(['odd', '5-10-200bb', 'other'])).toEqual(['5-10-200bb', 'odd', 'other']);
    expect(byStakesThenDepth('odd', 'other')).toBe(0);
  });

  it('draws the rows in that order however the keys arrive', () => {
    for (let n = 2; n <= 16; n++) for (const [w, h] of [[1360, 700], [1200, 560], [1648, 900]]) {
      expect(gridOf([...PRIORITY.slice(0, n)].reverse(), w, h).rows.flat(), `${n} at ${w}x${h}`).toEqual(sortKeys(PRIORITY.slice(0, n)));
    }
  });
});

describe("a table's neighbours", () => {
  const rows = [['a', 'b', 'c'], ['d', 'e']];

  it('steps one cell each way', () => {
    expect(STEP).toEqual({ left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] });
  });

  it('are left and right in its own row, never past its ends', () => {
    expect([neighbourKey(rows, 'b', 'left'), neighbourKey(rows, 'b', 'right')]).toEqual(['a', 'c']);
    expect(neighbourKey(rows, 'd', 'right')).toBe('e');
    expect(neighbourKey(rows, 'a', 'left')).toBeNull();
    expect(neighbourKey(rows, 'c', 'right')).toBeNull();
  });

  it('are the nearest table across in the row above or below, a short row centred, the left one of two as near', () => {
    expect(placeOf(rows, 'd')).toEqual([0.5, 1]);
    expect(neighbourKey(rows, 'b', 'down')).toBe('d');
    expect(neighbourKey(rows, 'c', 'down')).toBe('e');
    expect(neighbourKey(rows, 'd', 'up')).toBe('a');
    expect(neighbourKey(rows, 'e', 'up')).toBe('b');
  });

  it('are none past the top or the bottom row, and none for a table not on the grid', () => {
    expect(neighbourKey(rows, 'a', 'up')).toBeNull();
    expect(neighbourKey(rows, 'e', 'down')).toBeNull();
    expect(neighbourKey(rows, 'zz', 'left')).toBeNull();
    expect(placeOf(rows, 'zz')).toBeNull();
  });
});
