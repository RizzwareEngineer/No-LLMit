import { describe, expect, it } from 'vitest';
import type { ModelStats } from './stats';
import { fitFrom, robustRange, series } from './series';

describe("Trends' lines", () => {
  it("plot the engine's running bb/100, chips and big blinds", () => {
    const m = { cumulative_bb: [[0, 0], [10, 5], [200, -30]], cumulative_aiev_bb: [[0, 0], [10, 2]] } as unknown as ModelStats;
    expect(series(m, 'bb100')).toEqual([[0, 0], [10, 50], [200, -15]]);
    expect(series(m, 'bb')).toEqual([[0, 0], [10, 5], [200, -30]]);
    expect(series(m, 'chips', 10)).toEqual([[0, 0], [10, 50], [200, -300]]);
    expect(series(m, 'bb100', 1, true)).toEqual([[0, 0], [10, 20]]);
  });
});

describe("Trends' y fit", () => {
  it('fits the lines from their recent quarter at rest and the EV lines not at all', () => {
    expect(fitFrom(1)).toEqual({ lines: 0.75, evs: 1 });
  });

  it('fits its whole window on a narrow zoom, EV lines included', () => {
    const { lines, evs } = fitFrom(20 / 1250);
    expect(lines).toBeLessThan(0.02);
    expect(evs).toBeLessThan(0.001);
    expect(evs).toBeLessThanOrEqual(lines);
  });

  it('moves both cuts continuously: one pinch notch of 3% moves either by under 6% of the window', () => {
    for (let s = 1; s > 0.05; s *= 0.97) {
      const [a, b] = [fitFrom(s), fitFrom(s * 0.97)];
      expect(Math.abs(a.lines - b.lines), `share ${s.toFixed(3)}`).toBeLessThan(0.06);
      expect(Math.abs(a.evs - b.evs), `share ${s.toFixed(3)}`).toBeLessThan(0.06);
    }
  });

  it("fits the EV lines at least the lines' stretch below a three-quarter window", () => {
    for (let s = 0.01; s <= 0.75; s += 0.01) expect(fitFrom(s).evs, `share ${s.toFixed(2)}`).toBeLessThanOrEqual(fitFrom(s).lines + 1e-12);
  });

  it("keeps a zoomed stretch's values all inside its range when they are all must", () => {
    const vs = [-2400, -30, 5, 12, 40, 1500];
    const [lo, hi] = robustRange(vs, [], vs);
    for (const v of vs) {
      expect(v).toBeGreaterThan(lo);
      expect(v).toBeLessThan(hi);
    }
  });
});
