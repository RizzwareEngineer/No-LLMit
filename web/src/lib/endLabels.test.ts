import { describe, expect, it } from 'vitest';
import { rerank, stack } from './endLabels';

describe('stack', () => {
  it('spreads labels that overlap', () => {
    const [a, b] = stack([{ x: 0, w: 50, y: 50 }, { x: 10, w: 50, y: 50 }], 20, 0, 100);
    expect(b - a).toBeGreaterThanOrEqual(20);
  });

  it('leaves labels that stand apart where they are', () => {
    expect(stack([{ x: 0, w: 50, y: 50 }, { x: 80, w: 50, y: 50 }], 20, 0, 100)).toEqual([50, 50]);
  });
});

describe('rerank', () => {
  const ends = (v: Record<string, number>) => Object.entries(v).map(([name, v]) => ({ name, v }));

  it('ranks new lines by value, which is no overtake', () => {
    expect(rerank([], ends({ A: 1, B: 3, C: 2 }), 0)).toEqual({ order: ['B', 'C', 'A'], passes: [] });
    expect(rerank(['A', 'B'], ends({ A: 3, B: 1, C: 2 }), 0.5)).toEqual({ order: ['A', 'C', 'B'], passes: [] });
  });

  it('names who passed whom, and who took the lead', () => {
    expect(rerank(['A', 'B', 'C'], ends({ A: 5, B: 1, C: 2 }), 0.5)).toEqual({ order: ['A', 'C', 'B'], passes: [{ over: 'C', under: 'B', lead: false }] });
    expect(rerank(['A', 'B', 'C'], ends({ A: 5, B: 4, C: 6 }), 0.5)).toEqual({
      order: ['C', 'A', 'B'], passes: [{ over: 'C', under: 'B', lead: false }, { over: 'C', under: 'A', lead: true }],
    });
  });

  it('gives the lead only to the line that ends up first when two pass the leader at once', () => {
    const { order, passes } = rerank(['A', 'B', 'C'], ends({ A: 1, B: 3, C: 5 }), 0.5);
    expect(order).toEqual(['C', 'B', 'A']);
    expect(passes.filter(p => p.lead).map(p => p.over)).toEqual(['C']);
  });

  it('keeps the order of two lines closer than the gap, however often they cross', () => {
    let order = ['A', 'B'];
    for (const b of [1.2, 0.8, 1.4, 0.9]) {
      const next = rerank(order, ends({ A: 1, B: b }), 0.5);
      expect(next).toEqual({ order: ['A', 'B'], passes: [] });
      order = next.order;
    }
    expect(rerank(order, ends({ A: 1, B: 1.6 }), 0.5).order).toEqual(['B', 'A']);
  });

  it('gives no lead to the next line when the leader is switched off', () => {
    expect(rerank(['A', 'B', 'C'], ends({ B: 2, C: 1 }), 0.5)).toEqual({ order: ['B', 'C'], passes: [] });
  });
});
