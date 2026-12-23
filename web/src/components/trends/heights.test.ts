import { describe, expect, it } from 'vitest';
import { heightRange, resting, springStep } from './heights';
import type { Line, Span } from './lines';

const run = (from: Span, goal: Span, steps: number, seconds = 0.1) => {
  let spring = resting(from);
  return Array.from({ length: steps }, () => (spring = springStep(spring, goal, seconds)));
};

describe('springStep', () => {
  it('moves towards the goal without passing it, and comes to rest on it', () => {
    const steps = run([0, 100], [-20, 130], 60);
    const tops = steps.map(s => s.at[1]);
    expect(tops).toEqual([...tops].sort((a, b) => a - b));
    expect(Math.max(...tops)).toBeLessThanOrEqual(130);
    expect(steps.at(-1)).toEqual(resting([-20, 130]));
  });

  it('grows by no more than eight tenths of its height in a second', () => {
    expect(springStep(resting([0, 100]), [0, 100_000], 0.1).at).toEqual([0, 108]);
    expect(springStep(resting([0, 100]), [-100_000, 100], 0.1).at).toEqual([-8, 100]);
  });

  it('stays at rest on its goal', () => {
    expect(springStep(resting([0, 100]), [0, 100], 0.1)).toEqual(resting([0, 100]));
  });
});

describe('heightRange', () => {
  const line: Line = [[0, 900], [50, 10], [100, 20]];

  it('fits the recent hands and lets older ones leave', () => {
    const [low, high] = heightRange({ lines: [line], since: 50, tips: [20], keep: [] });
    expect([low, high].map(v => +v.toFixed(3))).toEqual([9.2, 20.8]);
  });

  it('keeps every value that has to stay in view', () => {
    expect(heightRange({ lines: [line], since: 50, tips: [20], keep: [900] })[1]).toBeGreaterThan(900);
  });

  it('makes room in time for a value to come, and not before that', () => {
    const seen = { lines: [line], since: 50, tips: [20], keep: [] };
    const at = (hand: number) => heightRange(seen, { points: [[hand, 60]], now: 100, handsPerSecond: 10, notice: 1 })[1];
    expect(at(110)).toBeGreaterThan(60);
    expect(at(180)).toBeLessThan(21);
  });

  it('has a range without a model', () => {
    const [low, high] = heightRange({ lines: [], since: 0, tips: [], keep: [] });
    expect(low).toBeLessThan(high);
  });
});
