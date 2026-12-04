import { describe, expect, it } from 'vitest';
import { dashRows } from './profileRows';

const SEATED = ['a', 'b', 'c'];

describe("Profiles' dash rows", () => {
  it('stay the seats through a replay: as many at every hand as at rest', () => {
    const joined: Record<string, number> = { a: 0, b: 1, c: 2, x: 1, y: 3 };
    const rowsAt = (h: number) => {
      const withHands = Object.keys(joined).filter(m => joined[m] <= h);
      const pending = Object.keys(joined).filter(m => joined[m] > h);
      return withHands.filter(m => SEATED.includes(m)).length + dashRows([], pending, SEATED, false).length;
    };
    for (const h of [0, 1, 2, 3]) expect(rowsAt(h), `hand ${h}`).toBe(SEATED.length);
  });

  it('leave out a model not seated by default, keep everyone waiting once each with All models, and make every model waiting a row without a lineup', () => {
    const cases: [string[], string[], string[] | undefined, boolean, string[]][] = [
      [[], ['b', 'x', 'y'], SEATED, false, ['b']],
      [['c'], ['c', 'x'], SEATED, true, ['c', 'x']],
      [[], ['x', 'y'], undefined, false, ['x', 'y']],
    ];
    for (const [noHands, pending, seated, all, rows] of cases) expect(dashRows(noHands, pending, seated, all)).toEqual(rows);
  });
});
