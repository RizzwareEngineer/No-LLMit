import { describe, expect, it } from 'vitest';
import type { ModelStats } from '@/lib/stats';
import type { Timeline } from '@/components/replay/timeline';
import { type Line, linesOf, reaches, settledHands, trace, valueAt, withBand } from './lines';

const model = { name: 'A', hands: 100, cumulative_bb: [[0, 0], [50, 10], [100, 30]], cumulative_aiev_bb: [[0, 0], [100, 20]], bb100_ci: [10, 50] } as unknown as ModelStats;
const timeline = { hands: 400, snaps: [200], profiles: [new Map([['A', { hands: 50 }]])] } as unknown as Timeline;
const scale = { metric: 'chips', bigBlind: 10, timeline: null } as const;
const line: Line = [[0, 0], [100, 10]];

describe('linesOf', () => {
  it('gives the chips won and the all-in EV of each model', () => {
    expect(linesOf([model], scale, false).get('A')).toEqual([[0, 0], [50, 100], [100, 300]]);
    expect(linesOf([model], scale, true).get('A')).toEqual([[0, 0], [100, 200]]);
    expect(linesOf([], scale, false).size).toBe(0);
  });

  it('puts them on the hands of the table once those are known', () => {
    expect(linesOf([model], { ...scale, timeline }, false).get('A')).toEqual([[0, 0], [200, 100], [400, 300]]);
  });
});

describe('settledHands', () => {
  it('tells from which hand a rate counts for the height; chips always count', () => {
    expect(settledHands([model], { ...scale, metric: 'bb100' }, 50).get('A')).toBe(50);
    expect(settledHands([model], { ...scale, metric: 'bb100', timeline }, 50).get('A')).toBe(200);
    expect(settledHands([model], { ...scale, metric: 'bb100', timeline }, 500).get('A')).toBe(Infinity);
    expect(settledHands([model], scale, 50).get('A')).toBe(-Infinity);
  });
});

describe('withBand', () => {
  it('gives half the width of the 95% band at each hand', () => {
    expect(withBand(model, [[25, 1], [100, 4]], { ...scale, metric: 'bb100' })).toEqual([[25, 1, 40], [100, 4, 20]]);
    expect(withBand(model, [[25, 1], [100, 4]], scale)).toEqual([[25, 1, 100], [100, 4, 200]]);
    expect(withBand(model, [], scale)).toEqual([]);
  });
});

describe('trace', () => {
  it('follows the line inside the hands on show, to the hand that is reached', () => {
    const part = trace(line, [20, 60], 50);
    expect(part[0]).toEqual([20, 2]);
    expect(part.at(-1)).toEqual([50, 5]);
    expect(part.every(([hand, value]) => Math.abs(value - hand / 10) < 1e-9)).toBe(true);
  });

  it('is empty for no line and where the line does not reach', () => {
    expect(trace([], [0, 10])).toEqual([]);
    expect(trace(line, [200, 300])).toEqual([]);
    expect(trace(line, [0, 100], -1)).toEqual([]);
  });

  it('gives one point for one hand', () => {
    expect(trace([[1, 3]], [0, 100])).toEqual([[1, 3]]);
  });

  it('lies between two lines on the way from one to the other', () => {
    const half = trace(line, [0, 200], Infinity, [[0, 20], [200, 20]], 0.5);
    expect(half[0]).toEqual([0, 10]);
    expect(half.at(-1)).toEqual([150, 15]);
  });
});

it('valueAt reads the line at a hand, and has no value before its first', () => {
  expect([valueAt(line, 50), valueAt(line, 500), valueAt([[10, 1], [20, 2]], 5), valueAt([], 5)]).toEqual([5, 10, null, null]);
});

it('reaches tells whether a line has hands in the range', () => {
  expect([reaches(line, [50, 200]), reaches(line, [100, 200]), reaches(line, [101, 200]), reaches([], [0, 9])]).toEqual([true, true, false, false]);
});
