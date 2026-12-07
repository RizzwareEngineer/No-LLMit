import { describe, expect, it } from 'vitest';
import type { GameState, ServerMessage } from './api';
import { applyMessage, tableFor } from './stream';
import { DEFAULT_TABLE, defaultTableOf } from './tableSwitches';
import { byStakesThenDepth, neighbourKey, placeOf, sortKeys, specOfKey } from './tableGrid';
import { keyedTables } from './tables';

const stateOf = (smallBlind: number, bigBlind: number, more: Partial<GameState> = {}) => ({ handNumber: 1, players: [], stakes: { smallBlind, bigBlind }, ...more }) as unknown as GameState;
const LINEUP: [string, number, number, number][] = [['1-2-200bb', 1, 2, 400], ['5-10-200bb', 5, 10, 2000], ['25-50-200bb', 25, 50, 10000], ['50-100-100bb', 50, 100, 10000]];
const snapshotOf = (lineup: typeof LINEUP, off: string[] = []): ServerMessage => ({
  seq: 1, type: 'snapshot',
  payload: { tables: Object.fromEntries(lineup.map(([key, sb, bb, start]) => [key, { startingStack: start, state: stateOf(sb, bb), turn: null, turnApplied: false, notice: null, buttonCards: [], buttonWinner: null, ...(off.includes(key) ? { off: true } : {}) }])) },
}) as ServerMessage;

describe('the order of tables', () => {
  it("keeps the stream's order however the snapshot happens to list them, never sorting by key", () => {
    const shuffled = [LINEUP[2], LINEUP[0], LINEUP[3], LINEUP[1]];
    expect(keyedTables(applyMessage({}, snapshotOf(shuffled), 0)).map(t => t.key)).toEqual(['25-50-200bb', '1-2-200bb', '50-100-100bb', '5-10-200bb']);
  });
});

describe('the default table', () => {
  const tables = keyedTables(applyMessage({}, snapshotOf(LINEUP), 0));

  it("is 5-10-200bb where the engine runs it, else the engine's first table, and none without tables", () => {
    expect(defaultTableOf(['1-2-200bb', '5-10-200bb', '25-50-200bb'])).toBe('5-10-200bb');
    expect(defaultTableOf(['25-50-200bb', '1-2-200bb'])).toBe('25-50-200bb');
    expect(defaultTableOf([])).toBeNull();
  });

  it('is the focused key when the stream has it', () => {
    expect(tableFor(tables, '25-50-200bb', DEFAULT_TABLE)?.key).toBe('25-50-200bb');
    expect(tableFor(tables, '1-2-200bb', DEFAULT_TABLE)?.key).toBe('1-2-200bb');
  });

  it('is the default key with no focus, else the first table', () => {
    expect(tableFor(tables, null, DEFAULT_TABLE)?.key).toBe('5-10-200bb');
    expect(tableFor(tables, null, '100-200-200bb')?.key).toBe('1-2-200bb');
    expect(tableFor([], null, DEFAULT_TABLE)).toBeNull();
  });

  it("is none for a focused key the stream does not have yet, never another table's numbers", () => {
    expect(tableFor(tables, '2-4-100bb', DEFAULT_TABLE)).toBeNull();
  });
});

describe('a table the engine does not run', () => {
  const tables = keyedTables(applyMessage({}, snapshotOf(LINEUP, ['1-2-200bb', '25-50-200bb']), 0));

  it('keeps its mark from the snapshot and is never the table shown: a focus on it or a default of it shows the default or first running table', () => {
    expect(tables.filter(t => t.off).map(t => t.key)).toEqual(['1-2-200bb', '25-50-200bb']);
    expect(tableFor(tables, '1-2-200bb', DEFAULT_TABLE)?.key).toBe('5-10-200bb');
    expect(tableFor(tables, null, '25-50-200bb')?.key).toBe('5-10-200bb');
    expect(tableFor(tables, '50-100-100bb', DEFAULT_TABLE)?.key).toBe('50-100-100bb');
  });

  it('lists no table at all while only tables the engine does not run are known, as before the first table arrives', () => {
    const boot = applyMessage({}, snapshotOf(LINEUP.filter(([key]) => key !== '5-10-200bb'), LINEUP.map(([key]) => key)), 0);
    expect(keyedTables(boot)).toEqual([]);
    expect(keyedTables(applyMessage(boot, snapshotOf(LINEUP, ['1-2-200bb', '25-50-200bb', '50-100-100bb']), 0)).map(t => t.key)).toEqual(LINEUP.map(([key]) => key));
  });
});

describe("the overview's order", () => {
  it('reads a key as its stakes and depth, and nothing else', () => {
    expect(specOfKey('5-10-200bb')).toEqual({ smallBlind: 5, bigBlind: 10, depth: 200 });
    expect(specOfKey('5-10')).toBeNull();
    expect(specOfKey('x5-10-200bb')).toBeNull();
  });

  it('sorts the stakes before the depth, the big blind before the small, and an unknown key last', () => {
    expect(sortKeys(['5-10-100bb', '1-2-1000bb'])).toEqual(['1-2-1000bb', '5-10-100bb']);
    expect(sortKeys(['2-10-100bb', '5-10-100bb', '1-10-500bb'])).toEqual(['1-10-500bb', '2-10-100bb', '5-10-100bb']);
    expect(sortKeys(['odd', '5-10-200bb', 'other'])).toEqual(['5-10-200bb', 'odd', 'other']);
    expect(byStakesThenDepth('odd', 'other')).toBe(0);
  });
});

describe("a table's neighbours", () => {
  const rows = [['a', 'b', 'c'], ['d', 'e']];

  it('are left and right in its own row, and the nearest table across in the row above or below, a short row centred, the left one of two as near', () => {
    expect([neighbourKey(rows, 'b', 'left'), neighbourKey(rows, 'b', 'right')]).toEqual(['a', 'c']);
    expect(neighbourKey(rows, 'd', 'right')).toBe('e');
    expect(placeOf(rows, 'd')).toEqual([0.5, 1]);
    expect(neighbourKey(rows, 'b', 'down')).toBe('d');
    expect(neighbourKey(rows, 'c', 'down')).toBe('e');
    expect(neighbourKey(rows, 'd', 'up')).toBe('a');
    expect(neighbourKey(rows, 'e', 'up')).toBe('b');
  });

  it('are none past the ends of a row, past the top or the bottom row, and for a table not on the grid', () => {
    expect(neighbourKey(rows, 'a', 'left')).toBeNull();
    expect(neighbourKey(rows, 'c', 'right')).toBeNull();
    expect(neighbourKey(rows, 'a', 'up')).toBeNull();
    expect(neighbourKey(rows, 'e', 'down')).toBeNull();
    expect(neighbourKey(rows, 'zz', 'left')).toBeNull();
    expect(placeOf(rows, 'zz')).toBeNull();
  });
});
