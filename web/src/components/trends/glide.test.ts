import { describe, expect, it } from 'vitest';
import { DEFAULTS } from './filters';
import { type Scene, drawLines, nextGlide, sceneOf } from './glide';
import type { Line, Span } from './lines';

const up: Line = [[0, 0], [100, 10]], flat: Line = [[0, 4], [100, 4]];
const whole = { won: new Map([['A', up], ['B', flat]]), allInEv: new Map([['A', flat], ['B', []]]) };
const show = { hands: [0, 100] as Span, zoom: null, replaying: false };
const windowOf = (s: Scene) => s.window;

describe('sceneOf', () => {
  it('has another key for another filter, range or line, and the same key while a zoom moves', () => {
    const plain = sceneOf(['A', 'B'], whole, DEFAULTS, show);
    const others = [
      sceneOf(['A'], whole, DEFAULTS, show),
      sceneOf(['A', 'B'], whole, { ...DEFAULTS, metric: 'chips' }, show),
      sceneOf(['A', 'B'], whole, { ...DEFAULTS, allInEv: true }, show),
      sceneOf(['A', 'B'], whole, DEFAULTS, { ...show, hands: [50, 100] }),
      sceneOf(['A', 'B'], whole, DEFAULTS, { ...show, replaying: true }),
      sceneOf(['A', 'B'], whole, DEFAULTS, { ...show, zoom: [10, 40] }),
    ];
    expect(new Set([plain, ...others].map(s => s.key)).size).toBe(7);
    expect(sceneOf(['A', 'B'], whole, DEFAULTS, { ...show, zoom: [20, 60] }).key).toBe(others[5].key);
  });

  it('holds only the all-in EV lines that exist, and can be empty', () => {
    expect([...sceneOf(['A', 'B'], whole, { ...DEFAULTS, allInEv: true }, show).allInEv.keys()]).toEqual(['A']);
    expect(sceneOf([], whole, DEFAULTS, show).lines.size).toBe(0);
  });
});

describe('nextGlide', () => {
  const first = sceneOf(['A', 'B'], whole, DEFAULTS, show), zoomed = sceneOf(['A', 'B'], whole, DEFAULTS, { ...show, zoom: [40, 60] });
  const rest = { from: first, to: first, seconds: 1 };

  it('stays the same while the scene does', () => {
    expect(nextGlide(rest, 1, first, windowOf, 1)).toBe(rest);
  });

  it('starts from where the last glide stands', () => {
    const glide = nextGlide(rest, 1, zoomed, windowOf, 1);
    expect([glide.from.window, glide.to.window]).toEqual([[0, 100], [40, 60]]);
    expect(nextGlide(glide, 0.5, first, windowOf, 2)).toEqual({ from: { ...zoomed, window: [20, 80] }, to: first, seconds: 2 });
  });

  it('follows a zoom that moves without a new glide', () => {
    const glide = { from: first, to: zoomed, seconds: 1 }, moved = { ...zoomed, window: [50, 70] as Span };
    expect(nextGlide(glide, 0.5, moved, windowOf, 1)).toEqual({ from: first, to: moved, seconds: 1 });
  });
});

describe('drawLines', () => {
  const lines = (...names: string[]) => new Map(names.map(name => [name, whole.won.get(name)!]));

  it('fades a line in while another fades out', () => {
    expect(drawLines(lines('A'), lines('B'), 0.25, [0, 100], 100).map(l => [l.name, l.opacity])).toEqual([['B', 0.25], ['A', 0.75]]);
    expect(drawLines(lines('A'), lines('B'), 1, [0, 100], 100).map(l => [l.name, l.opacity])).toEqual([['B', 1]]);
  });

  it('moves a line that stays from its old values to its new ones', () => {
    const [half] = drawLines(new Map([['A', up]]), new Map([['A', flat]]), 0.5, [0, 100], 100);
    expect([half.opacity, half.line[0], half.line.at(-1)]).toEqual([1, [0, 2], [100, 7]]);
  });

  it('draws nothing for no model', () => {
    expect(drawLines(new Map(), new Map(), 0.5, [0, 100], 100)).toEqual([]);
  });
});
