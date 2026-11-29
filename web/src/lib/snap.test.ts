import { describe, expect, it } from 'vitest';
import { snapTop } from './snap';

const H = 800;
const TOPS = [0, 1, 2, 3].map(i => i * H);

describe('putting the page back on a screen', () => {
  it('goes to the nearest screen when nothing says which way the page was going', () => {
    expect(snapTop(TOPS, H * 1.3, null, H)).toBe(TOPS[1]);
    expect(snapTop(TOPS, H * 1.7, null, H)).toBe(TOPS[2]);
  });

  it('goes on the way a deliberate scroll was going, never back to the screen it left', () => {
    expect(snapTop(TOPS, H * 1.35, TOPS[1], H)).toBe(TOPS[2]);
    expect(snapTop(TOPS, H * 1.65, TOPS[2], H)).toBe(TOPS[1]);
  });

  it('takes a small nudge back to where it was', () => {
    expect(snapTop(TOPS, H * 1.1, TOPS[1], H)).toBe(TOPS[1]);
    expect(snapTop(TOPS, H * 0.9, TOPS[1], H)).toBe(TOPS[1]);
  });

  it('only just into the screen after the next, settles on the nearest', () => {
    expect(snapTop(TOPS, H * 2.1, TOPS[1], H)).toBe(TOPS[2]);
  });

  it('has nowhere to go without screens', () => {
    expect(snapTop([], 100, 0, H)).toBe(null);
  });
});
