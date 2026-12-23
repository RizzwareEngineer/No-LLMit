import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setScreen } from '@/lib/paging';
import { afterTileMove, closeTile, forgetTiles, openTile, tileGrown, tileOutOfSight, tileState } from './tileMoves';

let reduced = false;
const now = () => [tileState().tile, tileState().phase];

beforeEach(() => {
  reduced = false;
  vi.useFakeTimers();
  vi.stubGlobal('document', { getElementById: () => null });
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
  vi.stubGlobal('requestAnimationFrame', (f: () => void) => setTimeout(f, 16));
});
afterEach(() => {
  forgetTiles();
  setScreen('');
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const opened = async () => {
  openTile('race');
  tileGrown();
  await vi.advanceTimersByTimeAsync(380);
};

describe('the way of a tile', () => {
  it('ends the opening 380 ms after the tile has grown', async () => {
    openTile('race');
    await vi.advanceTimersByTimeAsync(500);
    expect(now()).toEqual(['race', 'opening']);
    tileGrown();
    expect(now()).toEqual(['race', 'opened']);
    await vi.advanceTimersByTimeAsync(379);
    expect(now()).toEqual(['race', 'opened']);
    await vi.advanceTimersByTimeAsync(1);
    expect(now()).toEqual(['race', 'rest']);
  });

  it('ends the opening by itself after 2 seconds when nothing says that the tile has grown', async () => {
    openTile('race');
    await vi.advanceTimersByTimeAsync(1999);
    expect(now()).toEqual(['race', 'opening']);
    await vi.advanceTimersByTimeAsync(1);
    expect(now()).toEqual(['race', 'opened']);
  });

  it('fades for 120 ms and two frames, then shrinks for 550 ms', async () => {
    await opened();
    closeTile();
    expect(now()).toEqual(['race', 'fading']);
    await vi.advanceTimersByTimeAsync(120 + 31);
    expect(now()).toEqual(['race', 'fading']);
    await vi.advanceTimersByTimeAsync(1);
    expect(now()).toEqual([null, 'closing']);
    await vi.advanceTimersByTimeAsync(549);
    expect(now()).toEqual([null, 'closing']);
    await vi.advanceTimersByTimeAsync(1);
    expect(now()).toEqual([null, 'rest']);
  });

  it('opens and closes without the waits under reduced motion', async () => {
    reduced = true;
    openTile('pairwise');
    await vi.advanceTimersByTimeAsync(0);
    expect(now()).toEqual(['pairwise', 'rest']);
    closeTile();
    await vi.advanceTimersByTimeAsync(32 + 50);
    expect(now()).toEqual([null, 'rest']);
  });

  it('stays open when the page is on another screen', async () => {
    await opened();
    setScreen('about');
    closeTile();
    expect(now()).toEqual(['race', 'rest']);
  });

  it('lets a waiting page step go 80 ms after the way ends, and never at rest', async () => {
    const step = vi.fn();
    expect(afterTileMove(step)).toBe(false);
    openTile('race');
    expect(afterTileMove(step)).toBe(true);
    tileGrown();
    await vi.advanceTimersByTimeAsync(380 + 79);
    expect(step).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(step).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(step).toHaveBeenCalledTimes(1);
  });

  it('keeps a waiting page step through a second way that begins before it is let go', async () => {
    const step = vi.fn();
    await opened();
    closeTile();
    afterTileMove(step);
    await vi.advanceTimersByTimeAsync(120 + 32 + 550);
    openTile('pairwise');
    await vi.advanceTimersByTimeAsync(200);
    expect(step).not.toHaveBeenCalled();
    tileGrown();
    await vi.advanceTimersByTimeAsync(380 + 80);
    expect(step).toHaveBeenCalledTimes(1);
  });

  it('gets small without a way when the statistics leave the window', async () => {
    await opened();
    tileOutOfSight();
    expect(now()).toEqual([null, 'rest']);
  });
});
