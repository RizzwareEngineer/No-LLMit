import { describe, expect, it } from 'vitest';
import { stack } from './labelStack';

describe('stack', () => {
  it('spreads labels that overlap', () => {
    const [a, b] = stack([{ x: 0, w: 50, y: 50 }, { x: 10, w: 50, y: 50 }], 20, 0, 100);
    expect(b - a).toBeGreaterThanOrEqual(20);
  });

  it('leaves labels that stand apart where they are', () => {
    expect(stack([{ x: 0, w: 50, y: 50 }, { x: 80, w: 50, y: 50 }], 20, 0, 100)).toEqual([50, 50]);
  });
});
