import { describe, expect, it } from 'vitest';
import { dpadOf, dpadOn } from './dpad';
import { gridOf } from './tableGrid';

const nine = ['1-2-100bb', '1-2-200bb', '1-2-500bb', '5-10-100bb', '5-10-200bb', '5-10-500bb', '25-50-100bb', '25-50-200bb', '25-50-500bb'];
const rows = [['1-2-100bb', '1-2-200bb', '1-2-500bb'], ['5-10-100bb', '5-10-200bb', '5-10-500bb'], ['25-50-100bb', '25-50-200bb', '25-50-500bb']];
const targets = (r: string[][] | null, k: string | null) => Object.fromEntries(dpadOf(r, k).map(t => [t.dir, t.key]));
const NONE = { up: null, left: null, right: null, down: null };

describe("the d-pad's four arrows", () => {
  it('follow the grid the overview draws by stakes then depth, are all disabled with no grid, no table or a single table, and show only when the engine has more than one table', () => {
    const g = gridOf([...nine].reverse(), 1400, 600);
    expect(g.rows).toEqual(rows);
    expect(targets(g.rows, '5-10-200bb')).toEqual({ up: '1-2-200bb', left: '5-10-100bb', right: '5-10-500bb', down: '25-50-200bb' });
    expect(targets(rows, null)).toEqual(NONE);
    expect(targets(null, '5-10-200bb')).toEqual(NONE);
    expect(targets([['5-10-200bb']], '5-10-200bb')).toEqual(NONE);
    expect([4, 2, 1, 0].map(n => dpadOn(n, true))).toEqual([true, true, false, false]);
    expect(dpadOn(4, false), 'not on the overview').toBe(false);
  });
});
