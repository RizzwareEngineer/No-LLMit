import { describe, expect, it } from 'vitest';
import type { ModelStats } from './stats';
import { series } from './series';

describe("Trends' lines", () => {
  it("plot the engine's running bb/100, chips and big blinds", () => {
    const m = { cumulative_bb: [[0, 0], [10, 5], [200, -30]], cumulative_aiev_bb: [[0, 0], [10, 2]] } as unknown as ModelStats;
    expect(series(m, 'bb100')).toEqual([[0, 0], [10, 50], [200, -15]]);
    expect(series(m, 'bb')).toEqual([[0, 0], [10, 5], [200, -30]]);
    expect(series(m, 'chips', 10)).toEqual([[0, 0], [10, 50], [200, -300]]);
    expect(series(m, 'bb100', 1, true)).toEqual([[0, 0], [10, 20]]);
  });
});
