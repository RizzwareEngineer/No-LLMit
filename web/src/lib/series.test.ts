import { describe, expect, it } from 'vitest';
import type { ModelStats } from './stats';
import { fitRange, series, settledFrom, within } from './series';

describe("Trends' lines", () => {
  it("plot the engine's running bb/100, chips and big blinds", () => {
    const m = { cumulative_bb: [[0, 0], [10, 5], [200, -30]], cumulative_aiev_bb: [[0, 0], [10, 2]] } as unknown as ModelStats;
    expect(series(m, 'bb100')).toEqual([[0, 0], [10, 50], [200, -15]]);
    expect(series(m, 'bb')).toEqual([[0, 0], [10, 5], [200, -30]]);
    expect(series(m, 'chips', 10)).toEqual([[0, 0], [10, 50], [200, -300]]);
    expect(series(m, 'bb100', 1, true)).toEqual([[0, 0], [10, 20]]);
  });
});

describe('settledFrom', () => {
  it('is hand 100, or a quarter of the way while no model has played 400', () => {
    expect([8, 200, 400, 5000].map(settledFrom)).toEqual([2, 50, 100, 100]);
  });
});

describe('fitRange', () => {
  it('holds every value with a little air on both sides', () => {
    expect(fitRange([-50, 0, 50])).toEqual([-58, 58]);
    expect(fitRange([-20, -10])).toEqual([-20.8, -9.2]);
  });

  it('gives a flat line, and a chart without a line, a height', () => {
    expect(fitRange([5, 5])).toEqual([4, 6]);
    expect(fitRange([-300])).toEqual([-330, -270]);
    expect(fitRange([30, 30 + 1e-14]).map(Math.round)).toEqual([27, 33]);
    expect(fitRange([])).toEqual([-1, 1]);
  });
});

describe('within', () => {
  const line: [number, number][] = [[10, 0], [20, 10], [40, 30]];

  it('cuts a line at both ends of the window, between its points', () => {
    expect(within(line, 15, 30)).toEqual([[15, 5], [20, 10], [30, 20]]);
    expect(within(line, 0, 100)).toEqual(line);
  });

  it('is nothing for a line that ends before the window, starts after it or has no point', () => {
    expect([within(line, 50, 60), within(line, 0, 5), within([], 0, 5)]).toEqual([[], [], []]);
  });
});
