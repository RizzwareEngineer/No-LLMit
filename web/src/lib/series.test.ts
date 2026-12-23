import { describe, expect, it } from 'vitest';
import type { ModelStats } from './stats';
import { robustRange, series } from './series';

describe("Trends' lines", () => {
  it("plot the engine's running bb/100, chips and big blinds", () => {
    const m = { cumulative_bb: [[0, 0], [10, 5], [200, -30]], cumulative_aiev_bb: [[0, 0], [10, 2]] } as unknown as ModelStats;
    expect(series(m, 'bb100')).toEqual([[0, 0], [10, 50], [200, -15]]);
    expect(series(m, 'bb')).toEqual([[0, 0], [10, 5], [200, -30]]);
    expect(series(m, 'chips', 10)).toEqual([[0, 0], [10, 50], [200, -300]]);
    expect(series(m, 'bb100', 1, true)).toEqual([[0, 0], [10, 20]]);
  });
});

describe('robustRange', () => {
  it('is not stretched by one spike each way', () => {
    const [lo, hi] = robustRange([...Array.from({ length: 98 }, (_, i) => i - 49), 5000, -5000]);
    expect(lo).toBeGreaterThan(-60);
    expect(hi).toBeLessThan(60);
  });

  it('always holds a value that must stay in view', () => {
    expect(robustRange([0, 1, 2], [], [50])[1]).toBeGreaterThan(50);
  });
});
