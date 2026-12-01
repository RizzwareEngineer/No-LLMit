import { describe, expect, it } from 'vitest';
import { PLAY_MS, REPLAY_IDLE, TIMELINE_EVERY, replayClock, replayFrame, replayHand, replayProgress, timelineRefresh } from './replay';

describe('the History replay', () => {
  it('runs a minute from the first hand to the last', () => {
    expect(PLAY_MS).toBe(60_000);
  });

  it('shows now before it is started', () => {
    expect(REPLAY_IDLE).toEqual({ start: null, speed: 1, held: null });
    expect(replayProgress(REPLAY_IDLE, 123_456)).toBe(1);
    expect(replayHand(replayProgress(REPLAY_IDLE, 0), 500)).toBeNull();
  });

  it('plays from the first hand when started, a share of the way per share of the minute', () => {
    const c = replayClock(REPLAY_IDLE, { type: 'play', at: 10_000 });
    expect(c).toEqual({ start: 10_000, speed: 1, held: null });
    expect([10_000, 25_000, 40_000, 69_999].map(t => replayProgress(c, t))).toEqual([0, 0.25, 0.5, 59_999 / 60_000]);
    expect(replayHand(replayProgress(c, 25_000), 500)).toBe(125);
    expect(replayHand(0, 500)).toBe(0);
  });

  it('ends at now once the minute is up, and never runs before its start', () => {
    const c = replayClock(REPLAY_IDLE, { type: 'play', at: 10_000 });
    expect(replayProgress(c, 70_000)).toBe(1);
    expect(replayProgress(c, 999_999)).toBe(1);
    expect(replayProgress(c, 5_000)).toBe(0);
  });

  it('plays that many times faster at a test speed', () => {
    const c = replayClock(REPLAY_IDLE, { type: 'play', at: 0, speed: 4 });
    expect(c.speed).toBe(4);
    expect(replayProgress(c, 7_500)).toBe(0.5);
    expect(replayClock(REPLAY_IDLE, { type: 'play', at: 0, speed: 0 }).speed, 'no speed is the visitor\'s 1').toBe(1);
  });

  it('goes back to live on Skip, keeping its speed', () => {
    const playing = replayClock(REPLAY_IDLE, { type: 'play', at: 0, speed: 3 });
    const live = replayClock(playing, { type: 'skip' });
    expect(live).toEqual({ start: -Infinity, speed: 3, held: null });
    expect(replayProgress(live, 0)).toBe(1);
    expect(replayHand(replayProgress(live, 0), 500)).toBeNull();
  });

  it('counts as started once played or skipped, even skipped before it played', () => {
    expect(replayClock(REPLAY_IDLE, { type: 'skip' }).start).not.toBeNull();
  });

  it('starts over from the first hand on Replay', () => {
    const live = replayClock(replayClock(REPLAY_IDLE, { type: 'play', at: 0 }), { type: 'skip' });
    const again = replayClock(live, { type: 'play', at: 100_000 });
    expect(replayProgress(again, 100_000)).toBe(0);
    expect(replayProgress(again, 130_000)).toBe(0.5);
  });

  it("steps by the share a frame moved while playing, and none at rest or at the end", () => {
    const c = replayClock(REPLAY_IDLE, { type: 'play', at: 0 });
    expect(replayFrame(c, 6_000, 0)).toEqual({ progress: 0.1, step: 0.1 });
    expect(replayFrame(c, 6_000, 0.1)).toEqual({ progress: 0.1, step: 0 });
    expect(replayFrame(c, 12_000, 0.05).step).toBeCloseTo(0.15);
    expect(replayFrame(c, 60_000, 0.9)).toEqual({ progress: 1, step: 0 });
    expect(replayFrame(c, 3_000, 0.1)).toEqual({ progress: 0.05, step: 0 });
    expect(replayFrame(REPLAY_IDLE, 3_000, 1)).toEqual({ progress: 1, step: 0 });
  });

  it('holds the progress it reached on pause, and moves no further however long it is held', () => {
    const c = replayClock(replayClock(REPLAY_IDLE, { type: 'play', at: 0 }), { type: 'pause', progress: 0.25 });
    expect(c.held).toBe(0.25);
    expect(replayProgress(c, 15_000)).toBe(0.25);
    expect(replayProgress(c, 999_999)).toBe(0.25);
    expect(replayFrame(c, 50_000, 0.2)).toEqual({ progress: 0.25, step: 0 });
  });

  it('does not pause a replay at rest or at its end', () => {
    expect(replayClock(REPLAY_IDLE, { type: 'pause', progress: 1 })).toBe(REPLAY_IDLE);
  });

  it('resumes from where it was held at the speed it is given', () => {
    const held = replayClock(replayClock(REPLAY_IDLE, { type: 'play', at: 0 }), { type: 'pause', progress: 0.5 });
    const on = replayClock(held, { type: 'resume', at: 100_000, speed: 2 });
    expect(on).toEqual({ start: 100_000 - 15_000, speed: 2, held: null });
    expect(replayProgress(on, 100_000)).toBe(0.5);
    expect(replayProgress(on, 103_000)).toBeCloseTo(0.6);
    const running = replayClock(REPLAY_IDLE, { type: 'play', at: 0 });
    expect(replayClock(running, { type: 'resume', at: 5, speed: 9 }), 'nothing to resume').toBe(running);
  });

  it('seeks a running replay without holding it, and keeps a held one held', () => {
    const running = replayClock(REPLAY_IDLE, { type: 'play', at: 0 });
    const moved = replayClock(running, { type: 'seek', to: 0.75, at: 10_000, progress: 10_000 / 60_000 });
    expect(moved.held).toBeNull();
    expect(replayProgress(moved, 10_000)).toBe(0.75);
    const held = replayClock(running, { type: 'pause', progress: 0.1 });
    expect(replayClock(held, { type: 'seek', to: 0.4, at: 1, progress: 0.1 }).held).toBe(0.4);
  });

  it('seeks a replay at rest or ended into a held one, never onto the live end or before the first hand', () => {
    const fromRest = replayClock(REPLAY_IDLE, { type: 'seek', to: 0.3, at: 7, progress: 1 });
    expect(fromRest).toEqual({ start: 7, speed: 1, held: 0.3 });
    const ended = replayClock(REPLAY_IDLE, { type: 'skip' });
    expect(replayClock(ended, { type: 'seek', to: 2, at: 9, progress: 1 })).toEqual({ start: 9, speed: 1, held: 1 - 1e-6 });
    expect(replayClock(ended, { type: 'seek', to: -1, at: 9, progress: 1 }).held).toBe(0);
  });

  it('asks for the timeline once the stats arrive and again every 25 hands, not after every hand', () => {
    expect(TIMELINE_EVERY).toBe(25);
    expect(timelineRefresh(undefined)).toBeUndefined();
    const keys = new Set(Array.from({ length: 30 }, (_, i) => timelineRefresh(20 + i)));
    expect([...keys]).toEqual([0, 1]);
    expect([24, 25, 49, 50].map(timelineRefresh)).toEqual([0, 1, 1, 2]);
  });
});
