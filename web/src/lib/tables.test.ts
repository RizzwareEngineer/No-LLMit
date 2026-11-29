import { describe, expect, it } from 'vitest';
import type { GameState, ServerMessage } from './api';
import { EMPTY_TABLE, type TableView, applyMessage } from './stream';
import { DEFAULT_STAKES, type Dir, STEP, defaultTable, featuredFor, gridFor, keyedTables, neighbourOf, potBB, stakesOf, tableLabel } from './tables';

const stateOf = (smallBlind: number, bigBlind: number, more: Partial<GameState> = {}) => ({ handNumber: 1, players: [], stakes: { smallBlind, bigBlind }, ...more }) as unknown as GameState;
const view = (smallBlind: number, bigBlind: number, startingStack?: number, more: Partial<GameState> = {}): TableView => ({ ...EMPTY_TABLE, gameState: stateOf(smallBlind, bigBlind, more), ...(startingStack ? { startingStack } : {}) });
const keyedView = (key: string, t: TableView) => ({ ...t, key });
const LINEUP: [string, number, number, number][] = [['1-2-100bb', 1, 2, 200], ['5-10-200bb', 5, 10, 2000], ['25-50-500bb', 25, 50, 25000], ['50-100-100bb', 50, 100, 10000]];
const snapshotOf = (lineup: typeof LINEUP): ServerMessage => ({
  seq: 1, type: 'snapshot',
  payload: { tables: Object.fromEntries(lineup.map(([key, sb, bb, start]) => [key, { startingStack: start, state: stateOf(sb, bb), turn: null, turnApplied: false, notice: null, buttonCards: [], buttonWinner: null }])) },
}) as ServerMessage;

describe('the order of tables', () => {
  it("keeps the engine's configured order, stakes then starting stack, as the snapshot lists them", () => {
    const tables = keyedTables(applyMessage({}, snapshotOf(LINEUP), 0));
    expect(tables.map(t => t.key)).toEqual(['1-2-100bb', '5-10-200bb', '25-50-500bb', '50-100-100bb']);
    expect(tables.map(tableLabel)).toEqual(['1/2 · 100 bb', '5/10 · 200 bb', '25/50 · 500 bb', '50/100 · 100 bb']);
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

  it('is the focused key when the stream has it', () => {
    expect(defaultTable(tables, '25-50-500bb')?.key).toBe('25-50-500bb');
    expect(defaultTable(tables, '1-2-100bb')?.key).toBe('1-2-100bb');
  });

  it('is 5-10-200bb when the stream has it and no key is focused', () => {
    expect(defaultTable(tables, null)?.key).toBe('5-10-200bb');
  });

  it('is 5-10-200bb when the focused key is one the stream does not have', () => {
    expect(defaultTable(tables, '2-4-100bb')?.key).toBe('5-10-200bb');
  });

  it('is the 5/10 table whatever its key says', () => {
    expect(defaultTable([keyedView('a', view(1, 2)), keyedView('b', view(5, 10)), keyedView('c', view(5, 20))], null)?.key).toBe('b');
    expect(DEFAULT_STAKES).toEqual({ smallBlind: 5, bigBlind: 10 });
  });

  it('is never a table whose small blind alone or big blind alone is 5/10', () => {
    expect(defaultTable([keyedView('a', view(1, 2)), keyedView('b', view(5, 20)), keyedView('c', view(2, 10))], null)?.key).toBe('a');
  });

  it('is the first table when the stream has no 5/10 table', () => {
    expect(defaultTable([keyedView('x', view(25, 50)), keyedView('y', view(1, 2))], null)?.key).toBe('x');
  });

  it('is the first table of a 5/10 table with no state yet, and none when the stream has no tables', () => {
    expect(defaultTable([keyedView('x', EMPTY_TABLE), keyedView('y', view(1, 2))], null)?.key).toBe('x');
    expect(defaultTable([], '5-10-200bb')).toBeUndefined();
  });
});

describe("a table's label", () => {
  it('is the stakes and the starting stack in big blinds', () => {
    expect(tableLabel(view(5, 10, 2000))).toBe('5/10 · 200 bb');
  });

  it('is the stakes alone without a starting stack, or without a big blind', () => {
    expect(tableLabel(view(5, 10))).toBe('5/10');
    expect(tableLabel(view(0, 0, 2000))).toBe('0/0');
    expect(tableLabel(EMPTY_TABLE)).toBe('0/0');
  });

  it('reads no stakes as 0/0, and the pot in big blinds as the pot over the big blind', () => {
    expect(stakesOf(EMPTY_TABLE)).toEqual({ smallBlind: 0, bigBlind: 0 });
    expect(potBB(view(5, 10, 0, { pot: 250 }))).toBe(25);
    expect(potBB(view(0, 0, 0, { pot: 250 }))).toBe(250);
    expect(potBB(EMPTY_TABLE)).toBe(0);
  });
});

describe("the overview grid's neighbours", () => {
  const keys = ['a', 'b', 'c', 'd', 'e'];
  const n = (focus: number, d: Dir, cols = 2) => neighbourOf(keys, focus, cols, d);

  it('steps one cell each way', () => {
    expect(STEP).toEqual({ left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] });
  });

  it('finds left, right, up and down in a two-column grid', () => {
    expect([n(2, 'left'), n(2, 'right'), n(2, 'up'), n(2, 'down')]).toEqual([null, 'd', 'a', 'e']);
    expect([n(3, 'left'), n(3, 'right'), n(3, 'up'), n(3, 'down')]).toEqual(['c', null, 'b', null]);
  });

  it('never wraps a row edge into the next row', () => {
    expect(n(1, 'right')).toBeNull();
    expect(n(2, 'left')).toBeNull();
    expect(n(0, 'left', 3)).toBeNull();
    expect(n(2, 'right', 3)).toBeNull();
  });

  it('has no neighbour past the top, past the last table, or for a table not on the grid', () => {
    expect(n(0, 'up')).toBeNull();
    expect(n(1, 'up')).toBeNull();
    expect(n(4, 'down')).toBeNull();
    expect(n(4, 'right')).toBeNull();
    expect(n(-1, 'right')).toBeNull();
    expect(n(-1, 'down')).toBeNull();
  });

  it('finds the neighbours of the first table', () => {
    expect([n(0, 'left'), n(0, 'right'), n(0, 'up'), n(0, 'down')]).toEqual([null, 'b', null, 'c']);
  });

  it('finds the neighbours in a one-row grid as left and right only', () => {
    expect([n(1, 'left', 5), n(1, 'right', 5), n(1, 'up', 5), n(1, 'down', 5)]).toEqual(['a', 'c', null, null]);
    expect(n(4, 'left', 5)).toBe('d');
  });
});

describe("the overview's grid", () => {
  it('lays four tables in a 1360x600 box two by two at their largest', () => {
    expect(gridFor(4, 1360, 600)).toEqual({ cols: 2, rows: 2, s: 0.517, tw: 517, th: 265, cellW: 517, cellH: 289 });
  });

  it('draws one table up to 1.6 times its size, and one in a tall box under the box width', () => {
    expect(gridFor(1, 1360, 600)).toEqual({ cols: 1, rows: 1, s: 1.12, tw: 1120, th: 575, cellW: 1120, cellH: 599 });
    expect(gridFor(1, 4000, 4000).tw).toBe(1600);
    expect(gridFor(4, 600, 1400)).toEqual({ cols: 1, rows: 4, s: 0.6, tw: 600, th: 308, cellW: 600, cellH: 332 });
  });

  it('lays nine tables three by three in a 1360x700 box', () => {
    expect(gridFor(9, 1360, 700)).toEqual({ cols: 3, rows: 3, s: 0.381, tw: 381, th: 195, cellW: 381, cellH: 219 });
  });

  it('keeps every cell inside its box with the gaps between them', () => {
    for (const n of [1, 2, 3, 4, 5, 7, 9, 12, 24]) for (const [w, h] of [[1360, 600], [1000, 900], [1800, 700], [800, 1200]]) {
      const g = gridFor(n, w, h);
      expect(g.cols * g.rows, `${n} in ${w}x${h}`).toBeGreaterThanOrEqual(n);
      expect(g.cols * g.cellW + (g.cols - 1) * 20, `${n} in ${w}x${h} across`).toBeLessThanOrEqual(w);
      expect(g.rows * g.cellH + (g.rows - 1) * 20, `${n} in ${w}x${h} down`).toBeLessThanOrEqual(h);
      expect(g.th).toBe(Math.floor((514 * g.tw) / 1000));
    }
  });

  it('prefers more rows when two layouts draw tables about as large', () => {
    const g = gridFor(2, 1000, 1080);
    expect([g.cols, g.rows]).toEqual([1, 2]);
  });

  it('lays every count of tables in every box shape as it always has', () => {
    const got: string[] = [];
    for (const n of [0, 1, 2, 3, 5, 6, 8, 12]) for (const [w, h] of [[1360, 600], [700, 1300], [1000, 1080], [2400, 500]]) {
      const r = gridFor(n, w, h);
      got.push(`${n} ${w}x${h} ${r.cols}x${r.rows} ${r.tw}x${r.th}`);
    }
    expect(got).toEqual(["0 1360x600 1x0 1360x699", "0 700x1300 1x0 700x359", "0 1000x1080 1x0 1000x514", "0 2400x500 1x0 1600x822", "1 1360x600 1x1 1120x575", "1 700x1300 1x1 700x359", "1 1000x1080 1x1 1000x514", "1 2400x500 1x1 926x475", "2 1360x600 2x1 670x344", "2 700x1300 1x2 700x359", "2 1000x1080 1x2 984x505", "2 2400x500 2x1 926x475", "3 1360x600 2x2 517x265", "3 700x1300 1x3 700x359", "3 1000x1080 1x3 627x322", "3 2400x500 3x1 786x404", "5 1360x600 3x2 440x226", "5 700x1300 1x5 428x219", "5 1000x1080 2x3 490x251", "5 2400x500 5x1 464x238", "6 1360x600 3x2 440x226", "6 700x1300 1x6 342x175", "6 1000x1080 2x3 490x251", "6 2400x500 3x2 420x215", "8 1360x600 4x2 325x167", "8 700x1300 2x4 340x174", "8 1000x1080 2x4 449x230", "8 2400x500 4x2 420x215", "12 1360x600 4x3 316x162", "12 700x1300 2x6 340x174", "12 1000x1080 3x4 320x164", "12 2400x500 6x2 383x196"]);
  });

  it('features a table beside or under its wall in every box shape as it always has', () => {
    const got: string[] = [];
    for (const n of [2, 5, 8, 12]) for (const [w, h] of [[1360, 700], [3000, 600], [700, 1300], [500, 300]]) {
      const r = featuredFor(n, w, h);
      got.push(`${n} ${w}x${h} ${r.side ? 'side' : 'under'} ${r.fw}x${r.fh} ${r.rail.cols}x${r.rail.rows} ${r.rail.tw}`);
    }
    expect(got).toEqual(["2 1360x700 side 924x474 1x1 416", "2 3000x600 side 1120x575 1x1 1120", "2 700x1300 under 700x359 1x1 700", "2 500x300 side 330x169 1x1 150", "5 1360x700 under 892x458 4x1 325", "5 3000x600 side 1120x575 2x2 517", "5 700x1300 under 700x359 1x4 360", "5 500x300 under 338x173 4x1 110", "8 1360x700 under 593x304 4x2 276", "8 3000x600 side 1050x539 4x2 467", "8 700x1300 under 700x359 2x4 340", "8 500x300 under 192x98 4x2 87", "12 1360x700 side 544x279 3x4 252", "12 3000x600 side 1120x575 4x3 316", "12 700x1300 under 700x359 3x4 220", "12 500x300 side 230x118 3x4 70"]);
  });

  it('features the most active table large with the others as a wall beside or under it', () => {
    expect(featuredFor(8, 1360, 700)).toEqual({ side: false, fw: 593, fh: 304, rail: { cols: 4, rows: 2, s: 0.276, tw: 276, th: 141, cellW: 276, cellH: 165 }, score: 598.93 });
    const wide = featuredFor(5, 3000, 600);
    expect(wide.side).toBe(true);
    expect(wide.fw).toBeGreaterThan(wide.rail.tw);
  });
});
