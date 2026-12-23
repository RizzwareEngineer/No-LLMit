import { describe, expect, it } from 'vitest';
import { glidingHandTicks, gridTicks, movingHandTicks, nextValueTicks, niceTicks } from './ticks';

describe('niceTicks', () => {
  const inside = (lo: number, hi: number, count: number, integer?: boolean) => niceTicks(lo, hi, count, integer).filter(t => t >= lo && t <= hi);

  it('puts round marks over small, large and negative values', () => {
    expect(inside(0, 0.8, 8)).toEqual([0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8]);
    expect(inside(-28_000, 42_000, 8)).toEqual([-20_000, -10_000, 0, 10_000, 20_000, 30_000, 40_000]);
    expect(inside(-95, -12, 8)).toEqual([-80, -60, -40, -20]);
  });

  it('reaches past both ends of the range', () => {
    expect(niceTicks(-95, -12, 8)).toEqual([-100, -80, -60, -40, -20, 0]);
  });

  it('gives one mark when every value is equal', () => {
    expect(niceTicks(5, 5, 8)).toEqual([5]);
    expect(niceTicks(0, 0, 8)).toEqual([0]);
  });

  it('marks whole hands only', () => {
    expect(inside(0, 1, 4, true)).toEqual([0, 1]);
    expect(inside(0, 3, 4, true)).toEqual([0, 1, 2, 3]);
    expect(inside(0, 625, 4, true)).toEqual([0, 200, 400, 600]);
  });

  it('never gives a negative zero', () => {
    expect(niceTicks(-1, 0.6, 8).some(t => Object.is(t, -0))).toBe(false);
  });
});

describe('gridTicks', () => {
  it.each([[-446, 557], [0, 37], [-12_000, 9_000], [3, 4], [-0.02, 0.05], [-900, -100]])('gives 6 to 8 marks inside [%d, %d]', (lo, hi) => {
    const ticks = gridTicks(lo, hi);
    expect(ticks.length).toBeGreaterThanOrEqual(6);
    expect(ticks.length).toBeLessThanOrEqual(8);
    expect(ticks.every(t => t >= lo && t <= hi)).toBe(true);
  });

  it('gives the one value when every value is equal', () => {
    expect(new Set(gridTicks(5, 5))).toEqual(new Set([5]));
  });
});

describe('nextValueTicks', () => {
  const start = nextValueTicks({ step: 0, shown: [], leaving: [] }, [0, 70], 1);

  it('keeps its step while 6 to 8 marks fit, and the same marks while nothing changes', () => {
    expect(start).toEqual({ step: 10, shown: [0, 10, 20, 30, 40, 50, 60, 70], leaving: [] });
    expect(nextValueTicks(start, [0, 75], 1)).toBe(start);
    expect(nextValueTicks(start, [5, 65], 1)).toEqual({ step: 10, shown: [10, 20, 30, 40, 50, 60], leaving: [] });
  });

  it('lets old marks fade out where no new one stands close', () => {
    expect(nextValueTicks(start, [0, 105], 6)).toEqual({ step: 20, shown: [0, 20, 40, 60, 80, 100], leaving: [10, 30, 50, 70] });
    expect(nextValueTicks(start, [0, 105], 11).leaving).toEqual([]);
  });

  it('gives marks when every value is equal', () => {
    expect(nextValueTicks(start, [5, 5], 1).shown).toContain(5);
  });
});

describe('the marks under the hands', () => {
  it('fade at the edges of a moving window', () => {
    const ticks = movingHandTicks([100, 500], 0, 4, false);
    expect(ticks.filter(t => t.opacity === 1).map(t => t.hand)).toEqual([200, 300, 400]);
    expect(ticks.at(-1)).toEqual({ hand: 500, opacity: 0 });
  });

  it('show the finer marks early in a replay only', () => {
    const at150 = (finer: boolean) => movingHandTicks([0, 450], 0, 4, finer).find(t => t.hand === 100)!.opacity;
    expect(at150(false)).toBe(0);
    expect(at150(true)).toBeGreaterThan(0);
  });

  it('go from the old range to the new one', () => {
    const ticks = glidingHandTicks([0, 400], [0, 800], [0, 600], 0, 4, 0.25);
    expect(ticks).toEqual([{ hand: 0, opacity: 1 }, { hand: 100, opacity: 0.75 }, { hand: 200, opacity: 1 }, { hand: 300, opacity: 0.75 }, { hand: 400, opacity: 1 }, { hand: 600, opacity: 0.25 }]);
  });

  it('begin at the first hand played, also with one hand', () => {
    expect(glidingHandTicks([0, 1], [0, 1], [0, 1], 0, 10, 1).map(t => t.hand)).toEqual([0, 1]);
    expect(movingHandTicks([0, 1], 1, 10, false).every(t => t.hand >= 1)).toBe(true);
  });
});
