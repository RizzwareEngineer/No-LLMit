import { describe, expect, it } from 'vitest';
import { gridTicks, niceTicks } from './ticks';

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
