import { describe, expect, it } from 'vitest';
import { LOOP_START, STEP_MS, loopAfter, loopRuns, loopShows, nextStep, type Loop } from './aboutSteps';

describe('the step loop', () => {
  const ticks = (l: Loop, n: number) => Array.from({ length: n }).reduce<Loop>(x => loopAfter(x, { kind: 'tick' }), l);

  it('holds each step ten seconds and goes 1, 2, 3, 4 and back to 1', () => {
    expect(STEP_MS).toBe(10_000);
    expect([1, 2, 3, 4].map(n => nextStep(n as 1 | 2 | 3 | 4))).toEqual([2, 3, 4, 1]);
    expect([0, 1, 2, 3, 4].map(n => loopShows(ticks(LOOP_START, n)))).toEqual([1, 2, 3, 4, 1]);
  });

  it('stops on a clicked step, a second click on it goes on from that step, and a link pins without toggling off', () => {
    const pinned = loopAfter(ticks(LOOP_START, 1), { kind: 'click', step: 4 });
    expect(pinned).toEqual({ live: 2, pinned: 4 });
    expect(loopShows(ticks(pinned, 3))).toBe(4);
    expect(loopAfter(pinned, { kind: 'click', step: 3 })).toEqual({ live: 2, pinned: 3 });
    expect(loopAfter(pinned, { kind: 'click', step: 4 })).toEqual({ live: 4, pinned: null });
    expect(loopShows(ticks(loopAfter(pinned, { kind: 'click', step: 4 }), 1))).toBe(1);
    const on = loopAfter(LOOP_START, { kind: 'pin', step: 3 });
    expect(on).toEqual({ live: 1, pinned: 3 });
    expect(loopAfter(on, { kind: 'pin', step: 3 })).toBe(on);
  });

  it('runs only unpinned, on How, on screen, with the tab visible', () => {
    expect(loopRuns(LOOP_START, true, true, true)).toBe(true);
    expect(loopRuns(LOOP_START, false, true, true)).toBe(false);
    expect(loopRuns(LOOP_START, true, false, true)).toBe(false);
    expect(loopRuns(LOOP_START, true, true, false)).toBe(false);
    expect(loopRuns({ live: 1, pinned: 2 }, true, true, true)).toBe(false);
  });
});
