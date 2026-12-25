import { describe, expect, it } from 'vitest';
import { type ModelStats, noHandsRow } from '@/lib/stats';
import { curveOf } from './curve';

const curve = (cumulative_bb: [number, number][], bb100_ci: ModelStats['bb100_ci'] = null) =>
  curveOf({ ...noHandsRow('A'), hands: cumulative_bb.at(-1)?.[0] ?? 0, cumulative_bb, bb100_ci });

describe('the curve of the details sheet', () => {
  it('is none without hands', () => {
    expect(curve([])).toBeNull();
  });

  it('runs over the whole width, with zero always among the values', () => {
    const c = curve([[0, 0], [100, 10]])!;
    expect(c.line).toBe('M0,0L100,-10');
    expect([c.hands[0].place, c.hands.at(-1)!.place]).toEqual(['0%', '100%']);
    expect(c.values.map(v => v.at)).toContain(0);
    expect(c.last.text).toBe('+10.0');
  });

  it('shades there and back only with a 95% range', () => {
    expect(curve([[0, 0], [100, 10]])!.shade).toBeNull();
    expect(curve([[0, 0], [100, 10]], [-10, 30])!.shade).toBe('M0,0L100,-30L100,10L0,0Z');
  });

  it('leaves more room at the left for longer values', () => {
    expect(curve([[0, 0], [100, 9000]])!.margins.marginLeft).toBeGreaterThan(curve([[0, 0], [100, 9]])!.margins.marginLeft);
  });
});
