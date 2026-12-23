import { expect, it, describe } from 'vitest';
import type { ModelStats } from '@/lib/stats';
import { DEFAULTS } from './filters';
import { drawLines, sceneOf } from './glide';
import type { Line, Span } from './lines';
import { type View, bandInView, rangeInView } from './picture';

const lines: Record<string, Line> = { A: [[0, 0], [100, 0], [200, 50]], B: [[0, -900], [10, 0], [200, 0]] };
const whole = { won: new Map(Object.entries(lines)), allInEv: new Map<string, Line>([['A', [[0, 0], [200, 80]]], ['B', []]]) };

function viewOf(names: string[], { zoom = null as Span | null, now = 200, settledAt = -Infinity } = {}): View {
  const hands: Span = [0, 200], window = zoom ?? hands, scene = sceneOf(names, whole, DEFAULTS, { hands, zoom, replaying: now < 200 });
  return {
    scene, hands, now, window, from: window, to: window, mix: 1, zoomed: !!zoom, lines: drawLines(scene.lines, scene.lines, 1, window, now), allInEv: [],
    allInEvOn: false, whole, settledAt: new Map(names.map(name => [name, settledAt])),
  };
}

describe('rangeInView', () => {
  it('fits the later hands on a phone and every hand on a computer', () => {
    expect(rangeInView(viewOf(['A', 'B']), false, null)[0]).toBeGreaterThan(-10);
    expect(rangeInView(viewOf(['A', 'B']), true, null)[0]).toBeLessThan(-800);
  });

  it('leaves out hands that have not settled', () => {
    expect(rangeInView(viewOf(['A', 'B'], { settledAt: 20 }), true, null)[0]).toBeGreaterThan(-10);
  });

  it('holds the all-in EV line that a pointed label would show in a zoom', () => {
    expect(rangeInView(viewOf(['A']), false, null)[1]).toBeLessThan(60);
    expect(rangeInView(viewOf(['A'], { zoom: [180, 200] }), false, null)[1]).toBeGreaterThan(79);
  });

  it('makes room in a replay for what comes next', () => {
    const view = viewOf(['A'], { now: 100 });
    expect(rangeInView(view, true, null)[1]).toBeLessThan(2);
    expect(rangeInView(view, true, { now: 100, last: 200, handsPerSecond: 50, notice: 2 })[1]).toBeGreaterThan(50);
  });

  it('has a range without a model', () => {
    const [low, high] = rangeInView(viewOf([]), true, null);
    expect(low).toBeLessThan(high);
  });
});

it('bandInView follows the line of the model as it is drawn', () => {
  const model = { name: 'A', hands: 200, bb100_ci: [0, 20] } as unknown as ModelStats, scale = { metric: 'chips', bigBlind: 10, timeline: null } as const;
  const { points } = bandInView(viewOf(['A'], { now: 100 }), model, scale);
  expect([points[0], points.at(-1)!.slice(0, 2)]).toEqual([[0, 0, 0], [100, 0]]);
  expect(bandInView(viewOf([]), model, scale).points).toEqual([]);
});
