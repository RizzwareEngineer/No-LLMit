import { describe, expect, it } from 'vitest';
import { dashRows } from './profileRows';

const SEATED = ['a', 'b', 'c'];

describe("Profiles' dash rows", () => {
  it("leave out a model not seated with no hands yet at the replay's hand by default", () => {
    expect(dashRows([], ['b', 'x', 'y'], SEATED, false)).toEqual(['b']);
  });

  it('stay the seats through a replay: as many at every hand as at rest', () => {
    const joined: Record<string, number> = { a: 0, b: 1, c: 2, x: 1, y: 3 };
    const rowsAt = (h: number) => {
      const withHands = Object.keys(joined).filter(m => joined[m] <= h);
      const pending = Object.keys(joined).filter(m => joined[m] > h);
      return withHands.filter(m => SEATED.includes(m)).length + dashRows([], pending, SEATED, false).length;
    };
    for (const h of [0, 1, 2, 3]) expect(rowsAt(h), `hand ${h}`).toBe(SEATED.length);
  });

  it('keep everyone waiting for a hand with "All models", once each', () => {
    expect(dashRows(['c'], ['c', 'x'], SEATED, true)).toEqual(['c', 'x']);
  });

  it('make every model waiting a row without a lineup', () => {
    expect(dashRows([], ['x', 'y'], undefined, false)).toEqual(['x', 'y']);
  });
});
