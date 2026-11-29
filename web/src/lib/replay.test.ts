import { describe, expect, it } from 'vitest';
import { PLAY_MS, REPLAY_IDLE, replayClock, replayFrame, replayHand, replayProgress } from './replay';

describe('the History replay', () => {
  it('runs a minute from the first hand to the last', () => {
    expect(PLAY_MS).toBe(60_000);
  });

  it('shows now before it is started', () => {
    expect(REPLAY_IDLE).toEqual({ start: null, speed: 1 });
    expect(replayProgress(REPLAY_IDLE, 123_456)).toBe(1);
    expect(replayHand(replayProgress(REPLAY_IDLE, 0), 500)).toBeNull();
  });

  it('plays from the first hand when started, a share of the way per share of the minute', () => {
    const c = replayClock(REPLAY_IDLE, { type: 'play', at: 10_000 });
    expect(c).toEqual({ start: 10_000, speed: 1 });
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
    expect(live).toEqual({ start: -Infinity, speed: 3 });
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
});
