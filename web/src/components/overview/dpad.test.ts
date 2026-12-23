import { describe, expect, it } from 'vitest';
import { dpadOf } from './dpad';
import { EMPTY_TABLE } from '@/lib/stream';
import { GY, LABEL_H, gridOf } from './tableGrid';

const nine = ['1-2-100bb', '1-2-200bb', '1-2-500bb', '5-10-100bb', '5-10-200bb', '5-10-500bb', '25-50-100bb', '25-50-200bb', '25-50-500bb'];
const rows = [['1-2-100bb', '1-2-200bb', '1-2-500bb'], ['5-10-100bb', '5-10-200bb', '5-10-500bb'], ['25-50-100bb', '25-50-200bb', '25-50-500bb']];
const tables = (off: string[] = []) => [...nine, '100-200-200bb'].map(key => ({ ...EMPTY_TABLE, key, startingStack: 2000, off: off.includes(key) }));
const targets = (r: string[][], k: string | null, off?: string[]) => Object.fromEntries(dpadOf(r, k, tables(off)).map(t => [t.dir, t.to]));
const FOUR = ['1-2-200bb', '5-10-200bb', '25-50-200bb', '100-200-200bb'];
const NONE = { up: null, left: null, right: null, down: null };

describe("the d-pad's four arrows", () => {
  it('follow the grid the overview draws by stakes then depth, are all disabled with no grid, no table or a single table, and name a table that does not run without leading to it', () => {
    const g = gridOf([...nine].reverse(), 1400, 600);
    expect(g.rows).toEqual(rows);
    expect(targets(g.rows, '5-10-200bb')).toEqual({ up: '1-2-200bb', left: '5-10-100bb', right: '5-10-500bb', down: '25-50-200bb' });
    expect(targets(rows, null)).toEqual(NONE);
    expect(targets([], '5-10-200bb')).toEqual(NONE);
    expect(targets([['5-10-200bb']], '5-10-200bb')).toEqual(NONE);
    expect(dpadOf(rows, '1-2-200bb', tables(['1-2-100bb']))).toEqual([
      { dir: 'up', label: null, to: null },
      { dir: 'left', label: '0/0', to: null },
      { dir: 'right', label: '0/0', to: '1-2-500bb' },
      { dir: 'down', label: '0/0', to: '5-10-200bb' },
    ]);
  });

  it('point the same way whether or not the overview keeps room below its grid: the room shrinks the tables until they fit above it, never reshapes the grid', () => {
    const open = gridOf(FOUR, 1726, 500), roomy = gridOf(FOUR, 1726, 500, 74);
    expect(open.rows).toEqual([['1-2-200bb', '5-10-200bb'], ['25-50-200bb', '100-200-200bb']]);
    expect(roomy.rows).toEqual(open.rows);
    expect(targets(roomy.rows, '5-10-200bb')).toEqual(targets(open.rows, '5-10-200bb'));
    expect(roomy.tw).toBeLessThan(open.tw);
    expect(roomy.rows.length * (LABEL_H + roomy.th) + (roomy.rows.length - 1) * GY).toBeLessThanOrEqual(500 - 74);
    expect(gridOf(FOUR, 1726, 500, 0)).toEqual(open);
  });
});
