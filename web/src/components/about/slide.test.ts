import { describe, expect, it } from 'vitest';
import { slideOf } from './slide';

describe('the table slide between How and Why', () => {
  it('slides between How and Why only when How shows a table, and never with reduced motion or to Next', () => {
    expect(slideOf('how', 'why', true, false)).toBe('why');
    expect(slideOf('how', 'why', false, false)).toBeNull();
    expect(slideOf('why', 'how', true, false)).toBe('how');
    expect(slideOf('why', 'how', false, false)).toBeNull();
    expect(slideOf('how', 'why', true, true)).toBeNull();
    expect(slideOf('why', 'how', true, true)).toBeNull();
    for (const [a, b] of [['how', 'next'], ['why', 'next'], ['next', 'why'], ['next', 'how'], ['why', 'why']] as const) expect(slideOf(a, b, true, false)).toBeNull();
  });
});
