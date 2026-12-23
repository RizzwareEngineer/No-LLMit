import { describe, expect, it } from 'vitest';
import { PLAY_MS, REPLAY_IDLE, TIMELINE_EVERY, atHands, replayClock, replayFrame, replayHand, replayProgress, timelineAsk, timelineRefresh } from './replay';

const M = PLAY_MS;

describe('the History replay', () => {
  it('runs for 120 seconds', () => {
    expect(PLAY_MS).toBe(120_000);
  });

  it('shows now before it is started', () => {
    expect(REPLAY_IDLE).toEqual({ start: null, speed: 1, held: null });
    expect(replayProgress(REPLAY_IDLE, 123_456)).toBe(1);
    expect(replayHand(replayProgress(REPLAY_IDLE, 0), 500)).toBeNull();
  });

  it('plays from the first hand when started, a share of the way per share of its run, that many times faster at a test speed', () => {
    const c = replayClock(REPLAY_IDLE, { type: 'play', at: 10_000 });
    expect(c).toEqual({ start: 10_000, speed: 1, held: null });
    expect([0, M / 4, M / 2, M - 1].map(t => replayProgress(c, 10_000 + t))).toEqual([0, 0.25, 0.5, (M - 1) / M]);
    expect(replayHand(replayProgress(c, 10_000 + M / 4), 500)).toBe(125);
    expect(replayHand(0, 500)).toBe(0);
    const fast = replayClock(REPLAY_IDLE, { type: 'play', at: 0, speed: 4 });
    expect(fast.speed).toBe(4);
    expect(replayProgress(fast, M / 8)).toBe(0.5);
    expect(replayClock(REPLAY_IDLE, { type: 'play', at: 0, speed: 0 }).speed, 'no speed is the visitor\'s 1').toBe(1);
  });

  it('ends at now once its run is up, and never runs before its start', () => {
    const c = replayClock(REPLAY_IDLE, { type: 'play', at: 10_000 });
    expect(replayProgress(c, 10_000 + M)).toBe(1);
    expect(replayProgress(c, 999_999)).toBe(1);
    expect(replayProgress(c, 5_000)).toBe(0);
  });

  it('goes back to live on Skip, keeping its speed, and starts over from the first hand on Replay', () => {
    const playing = replayClock(REPLAY_IDLE, { type: 'play', at: 0, speed: 3 });
    const live = replayClock(playing, { type: 'skip' });
    expect(live).toEqual({ start: -Infinity, speed: 3, held: null });
    expect(replayProgress(live, 0)).toBe(1);
    expect(replayHand(replayProgress(live, 0), 500)).toBeNull();
    expect(replayClock(REPLAY_IDLE, { type: 'skip' }).start, 'skipped before it played counts as started').not.toBeNull();
    const again = replayClock(live, { type: 'play', at: 100_000 });
    expect(replayProgress(again, 100_000)).toBe(0);
    expect(replayProgress(again, 100_000 + M / 2)).toBe(0.5);
  });

  it('holds the progress it reached on pause, and moves no further however long it is held', () => {
    const c = replayClock(replayClock(REPLAY_IDLE, { type: 'play', at: 0 }), { type: 'pause', progress: 0.25 });
    expect(c.held).toBe(0.25);
    expect(replayProgress(c, 15_000)).toBe(0.25);
    expect(replayProgress(c, 999_999)).toBe(0.25);
    expect(replayFrame(c, 50_000, 0.2)).toEqual({ progress: 0.25, step: 0 });
    expect(replayClock(REPLAY_IDLE, { type: 'pause', progress: 1 }), 'a replay at rest is not paused').toBe(REPLAY_IDLE);
  });

  it('resumes from where it was held at the speed it is given', () => {
    const held = replayClock(replayClock(REPLAY_IDLE, { type: 'play', at: 0 }), { type: 'pause', progress: 0.5 });
    const on = replayClock(held, { type: 'resume', at: 100_000, speed: 2 });
    expect(on).toEqual({ start: 100_000 - M / 4, speed: 2, held: null });
    expect(replayProgress(on, 100_000)).toBe(0.5);
    expect(replayProgress(on, 100_000 + M / 20)).toBeCloseTo(0.6);
    const running = replayClock(REPLAY_IDLE, { type: 'play', at: 0 });
    expect(replayClock(running, { type: 'resume', at: 5, speed: 9 }), 'nothing to resume').toBe(running);
  });

  it('seeks a running replay without holding it, and keeps a held one held', () => {
    const running = replayClock(REPLAY_IDLE, { type: 'play', at: 0 });
    const moved = replayClock(running, { type: 'seek', to: 0.75, at: 10_000, progress: 10_000 / M });
    expect(moved.held).toBeNull();
    expect(replayProgress(moved, 10_000)).toBe(0.75);
    const held = replayClock(running, { type: 'pause', progress: 0.1 });
    expect(replayClock(held, { type: 'seek', to: 0.4, at: 1, progress: 0.1 }).held).toBe(0.4);
  });

  it('seeks a replay at rest or ended into a held one, never onto the live end or before the first hand', () => {
    const fromRest = replayClock(REPLAY_IDLE, { type: 'seek', to: 0.3, at: 7, progress: 1 });
    expect(fromRest).toEqual({ start: 7, speed: 1, held: 0.3 });
    const ended = replayClock(REPLAY_IDLE, { type: 'skip' });
    expect(replayClock(ended, { type: 'seek', to: 2, at: 9, progress: 1 })).toEqual({ start: 9, speed: 1, held: 1 - Number.EPSILON / 2 });
    expect(replayClock(ended, { type: 'seek', to: -1, at: 9, progress: 1 }).held).toBe(0);
  });

  it('shows the hand it is sought to, for every hand of every total up to 3,000, the last one too', () => {
    const wrong: string[] = [];
    for (let total = 1; total <= 3000; total++) for (let hand = 0; hand <= total; hand++) {
      const c = replayClock(REPLAY_IDLE, { type: 'seek', to: hand / total, at: 0, progress: 1 });
      if (replayHand(replayProgress(c, 0), total) !== hand) wrong.push(`${hand} of ${total}`);
    }
    expect({ wrong: wrong.length, first: wrong.slice(0, 5) }).toEqual({ wrong: 0, first: [] });
  });

  it('names every hand of a long history, and none more than a thousandth of a hand early', () => {
    for (const total of [100_000, 1_234_567, 10_000_000]) {
      for (const hand of [1, 2, Math.floor(total / 3), total - 1, total]) {
        const c = replayClock(REPLAY_IDLE, { type: 'seek', to: hand / total, at: 0, progress: 1 });
        expect(replayHand(replayProgress(c, 0), total)).toBe(hand);
        expect(replayHand((hand - 0.001) / total, total)).toBe(hand - 1);
      }
    }
  });

  it('asks for the timeline once the stats arrive and again every 25 hands, not after every hand', () => {
    expect(TIMELINE_EVERY).toBe(25);
    expect(timelineRefresh(undefined)).toBeUndefined();
    const keys = new Set(Array.from({ length: 30 }, (_, i) => timelineRefresh(20 + i)));
    expect([...keys]).toEqual([0, 1]);
    expect([24, 25, 49, 50].map(timelineRefresh)).toEqual([0, 1, 1, 2]);
  });

  it('asks again in a replay that knows fewer hands than the stats, once per hand, and not for going back to live', () => {
    const asks = (steps: [hands: number | undefined, known: number | undefined, replaying: boolean][]) => {
      let ask: ReturnType<typeof timelineAsk>;
      return steps.map(step => (ask = timelineAsk(ask, ...step))?.times);
    };
    expect(asks([[undefined, undefined, false], [30, undefined, false], [45, 30, false], [50, 30, false]]), 'at rest').toEqual([undefined, 1, 1, 2]);
    expect(asks([[30, undefined, false], [30, 30, true], [30, 30, false]]), 'a timeline that knows every hand').toEqual([1, 1, 1]);
    expect(asks([[30, undefined, false], [45, 30, true], [45, 30, true], [45, 45, true], [46, 45, true], [46, 46, false]])).toEqual([1, 2, 2, 2, 3, 3]);
    expect(asks([[30, undefined, false], [49, 50, true], [50, 50, true], [50, 50, false]]), 'a timeline ahead of the stats').toEqual([1, 1, 1, 1]);
    expect(asks([[30, undefined, false], [45, 30, true], [45, 30, false], [45, 30, true]]), 'a failed request waits for the next hand or the next replay').toEqual([1, 2, 2, 3]);
  });

  it('counts the hands of the stats on a timeline that is older than them, and keeps a timeline that is not', () => {
    const tl = { hands: 40, snaps: [20, 40] };
    expect(atHands(tl, 41)).toEqual({ hands: 41, snaps: [20, 40] });
    expect(atHands(tl, 40)).toBe(tl);
    expect(atHands(tl, 39)).toBe(tl);
    expect(atHands(tl, undefined)).toBe(tl);
    expect(atHands(null, 41)).toBeNull();
  });
});
