import { describe, expect, it } from 'vitest';
import { pageStep, restingStop, snapTop } from './snap';

const H = 800;
const TOPS = [0, 1, 2, 3].map(i => i * H);

describe('putting the page back on a screen', () => {
  it('goes on the way a deliberate scroll was going, takes a small nudge back, and only just into the screen after the next settles on the nearest', () => {
    expect(snapTop(TOPS, H * 1.35, TOPS[1], H)).toBe(TOPS[2]);
    expect(snapTop(TOPS, H * 1.65, TOPS[2], H)).toBe(TOPS[1]);
    expect(snapTop(TOPS, H * 1.1, TOPS[1], H)).toBe(TOPS[1]);
    expect(snapTop(TOPS, H * 0.9, TOPS[1], H)).toBe(TOPS[1]);
    expect(snapTop(TOPS, H * 2.1, TOPS[1], H)).toBe(TOPS[2]);
  });

  it('goes to the nearest screen when nothing says which way the page was going, and nowhere without screens', () => {
    expect(snapTop(TOPS, H * 1.3, null, H)).toBe(TOPS[1]);
    expect(snapTop(TOPS, H * 1.7, null, H)).toBe(TOPS[2]);
    expect(snapTop([], 100, 0, H)).toBe(null);
  });
});

const PAGE = [{ id: '', top: 0, height: H }, { id: 'stats', top: H, height: H }, { id: 'about', top: 2 * H, height: H }];

describe('one page step', () => {
  it('goes to the next screen either way, also from between two screens, and nowhere past the first and the last', () => {
    expect(pageStep(PAGE, 0, H, 1, false)).toEqual({ id: 'stats', top: H });
    expect(pageStep(PAGE, 2 * H, H, -1, false)).toEqual({ id: 'stats', top: H });
    expect(pageStep(PAGE, H * 1.4, H, 1, false)).toEqual({ id: 'about', top: 2 * H });
    expect(pageStep(PAGE, H * 1.4, H, -1, false)).toEqual({ id: 'stats', top: H });
    expect(pageStep(PAGE, 0, H, -1, false)).toBeNull();
    expect(pageStep(PAGE, 2 * H, H, 1, false)).toBeNull();
    expect(pageStep([...PAGE, { id: 'later', top: 3 * H, height: H }], 2 * H, H, 1, false)).toBeNull();
  });

  it('goes one window at most in a screen taller than the window', () => {
    const tall = [{ id: '', top: 0, height: 2.5 * H }, { id: 'stats', top: 2.5 * H, height: H }];
    expect(pageStep(tall, 0, H, 1, false)).toEqual({ id: '', top: H });
    expect(pageStep(tall, H * 2, H, 1, false)).toEqual({ id: 'stats', top: 2.5 * H });
  });

  it('closes an opened tile first, both ways, and only from the statistics', () => {
    expect(pageStep(PAGE, H, H, 1, true)).toBe('close tile');
    expect(pageStep(PAGE, H, H, -1, true)).toBe('close tile');
    expect(pageStep(PAGE, 2 * H, H, -1, true)).toEqual({ id: 'stats', top: H });
  });
});

describe('where the page comes to rest', () => {
  it('stays where it is inside a screen, and goes to the nearest one from between two', () => {
    expect(restingStop(PAGE, H, H, 0, null)).toEqual({ id: 'stats', top: H });
    expect(restingStop([{ id: '', top: 0, height: 2 * H }], H * 0.5, H, 0, null)).toEqual({ id: '', top: H * 0.5 });
    expect(restingStop(PAGE, H * 1.3, H, 0, null)).toMatchObject({ id: 'stats', top: H });
    expect(restingStop(PAGE, H * 1.3, H, 0, H)).toMatchObject({ id: 'about', top: 2 * H });
  });

  it('never goes above the screen that holds the focus, and nowhere without screens', () => {
    expect(restingStop(PAGE, 0, H, H, null)).toMatchObject({ id: 'stats', top: H });
    expect(restingStop([], 0, H, 0, null)).toBeNull();
  });
});
