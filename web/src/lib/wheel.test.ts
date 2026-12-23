import { describe, expect, it } from 'vitest';
import { type WheelAction, type WheelState, screenRoom, wheelPaged, wheelPx, wheelStart, wheelStep, zoomTail, zoomed } from './wheel';

const free = { inside: () => false, room: () => ({ room: 0, ahead: null }) };
function run(deltas: number[], gap = 16, opts: Partial<typeof free> = {}, from: WheelState = wheelStart(), t0 = 1000) {
  let s = from;
  const acts: WheelAction['kind'][] = [];
  deltas.forEach((dy, i) => {
    const t = t0 + i * gap;
    const [n, a] = wheelStep(s, { t, dx: 0, dy, px: Math.abs(dy), ...free, ...opts });
    s = a.kind === 'page' ? wheelPaged(n, t, true) : n;
    acts.push(a.kind);
  });
  return { s, acts, pages: acts.filter(a => a === 'page').length };
}
const SWIPE = [2, 4, 8, 14, 22, 30, 34, 30, 24, 18, 12, 8, 5, 3, 2, 1, 1];

describe('the page wheel', () => {
  it('pages exactly once for one mouse notch, and for one trackpad swipe and its momentum', () => {
    expect(run([100]).pages).toBe(1);
    expect(run(SWIPE).pages).toBe(1);
  });

  it('pages for a slow two-finger scroll whose every step is tiny', () => {
    expect(run(Array(40).fill(1)).pages).toBe(1);
    expect(run(Array(40).fill(2)).pages).toBe(1);
    expect(run([1, 1, 2, 2, 3, 3, 3, 3, 2, 2, 1, 1]).pages).toBe(1);
  });

  it('does not page again for the sparse end of a long momentum tail', () => {
    const first = run(SWIPE);
    const tail = run([1, 1, 1, 1, 1, 1], 250, {}, first.s, 1000 + SWIPE.length * 16 + 250);
    expect(first.pages + tail.pages).toBe(1);
  });

  it('pages again for a second swipe started while the first one\'s momentum still runs', () => {
    expect(run([...SWIPE.slice(0, 10), ...SWIPE]).pages).toBe(2);
  });

  it('pages at once the other way on a deliberate reversal', () => {
    const { acts } = run([...SWIPE.slice(0, 8), -12, -20, -30]);
    expect(acts.filter(a => a === 'page').length).toBe(2);
  });

  it('leaves a panel that can still scroll to the browser, and hands the same gesture to the page once the panel is at its end', () => {
    let inside = true;
    let s = wheelStart();
    const kinds: string[] = [];
    SWIPE.forEach((dy, i) => {
      if (i === 6) inside = false;
      const [n, a] = wheelStep(s, { t: 1000 + i * 16, dx: 0, dy, px: dy, inside: () => inside, room: () => ({ room: 0, ahead: null }) });
      s = a.kind === 'page' ? wheelPaged(n, 1000 + i * 16, true) : n;
      kinds.push(a.kind);
    });
    expect(kinds.slice(0, 6).every(k => k === 'native')).toBe(true);
    expect(kinds.filter(k => k === 'page').length).toBe(1);
  });

  it('scrolls a screen taller than the window inside itself before it pages', () => {
    const { acts } = run([30, 30], 16, { room: () => ({ room: 200, ahead: null }) });
    expect(acts).toEqual(['scroll', 'scroll']);
  });

  it('does not arm the lock when the page could not move, so the reversal that follows is not swallowed', () => {
    let s = wheelStart();
    const [n] = wheelStep(s, { t: 1000, dx: 0, dy: 100, px: 100, ...free });
    s = wheelPaged(n, 1000, false);
    const [, a] = wheelStep(s, { t: 1100, dx: 0, dy: -100, px: 100, ...free });
    expect(a.kind).toBe('page');
  });

  it('leaves a clear sideways swipe to the browser and holds a sideways step during a page', () => {
    const [, a] = wheelStep(wheelStart(), { t: 1000, dx: 40, dy: 2, px: 2, ...free });
    expect(a.kind).toBe('native');
    const locked = wheelPaged(wheelStart(), 1000, true);
    const [, b] = wheelStep(locked, { t: 1100, dx: 40, dy: 2, px: 2, ...free });
    expect(b.kind).toBe('hold');
  });
});

describe('the room for the wheel inside a screen', () => {
  const H = 800, none = () => [];
  it('is none in a screen as tall as the window, and the rest of a taller one in the wheel\'s direction', () => {
    expect(screenRoom({ top: 0, bottom: H + 8 }, none, H, 1)).toEqual({ room: 0, ahead: null });
    expect(screenRoom({ top: -100, bottom: 1500 }, none, H, 1)).toEqual({ room: 700, ahead: null });
    expect(screenRoom({ top: -100, bottom: 1500 }, none, H, -1)).toEqual({ room: 100, ahead: null });
  });

  it('ends at a stop inside the screen, and names the stop in the window as the next one down', () => {
    expect(screenRoom({ top: 0, bottom: 1600 }, () => [1000], H, 1)).toEqual({ room: 200, ahead: null });
    expect(screenRoom({ top: -100, bottom: 1500 }, () => [700], H, 1)).toEqual({ room: 0, ahead: 700 });
    expect(screenRoom({ top: -900, bottom: 700 }, () => [-300], H, -1)).toEqual({ room: 300, ahead: null });
  });

  it('counts a wheel that speaks in lines or in pages in pixels', () => {
    expect([0, 1, 2].map(deltaMode => wheelPx({ deltaY: -3, deltaMode }, H))).toEqual([3, 120, 2400]);
  });
});

describe('the Trends zoom\'s tail', () => {
  it('holds the decaying tail of a zoom, lets a new scroll through as soon as it grows, and never holds a plain scroll after a pause', () => {
    let z = zoomed(1000), held: boolean;
    [z, held] = zoomTail(z, 1010, 20);
    expect(held).toBe(true);
    [z, held] = zoomTail(z, 1020, 10);
    expect(held).toBe(true);
    [z, held] = zoomTail(z, 1030, 30);
    expect(held).toBe(false);
    [, held] = zoomTail(z, 1040, 5);
    expect(held).toBe(false);
    [, held] = zoomTail(zoomed(1000), 2000, 1);
    expect(held).toBe(false);
  });
});
