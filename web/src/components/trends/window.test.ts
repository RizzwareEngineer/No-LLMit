import { describe, expect, it } from 'vitest';
import type { Line } from './lines';
import { handsToShow, moveWindow, replaySpan, replayStart, replayWindow, zoomAround } from './window';

const upTo = (last: number, first = 0): Line => [[first, 0], [last, 5]];

describe('zoomAround', () => {
  it('keeps the hand under the pointer at its place on the screen', () => {
    expect(zoomAround([0, 1000], 400, 0.5, 200)).toEqual([300, 500]);
    expect(zoomAround([0, 1000], 400, 0.25, 200)).toEqual([350, 550]);
  });

  it('stops at the first and the last hand', () => {
    expect(zoomAround([0, 1000], 10, 0.5, 200)).toEqual([0, 200]);
    expect(zoomAround([0, 1000], 990, 0.5, 200)).toEqual([800, 1000]);
  });

  it('shows no fewer than 20 hands, and is no zoom once every hand is in view', () => {
    expect(zoomAround([0, 1000], 500, 0.5, 3)).toEqual([490, 510]);
    expect(zoomAround([0, 1000], 500, 0.5, 1000)).toBeNull();
    expect(zoomAround([0, 12], 6, 0.5, 3)).toBeNull();
  });
});

describe('moveWindow', () => {
  it('moves the window and stops it at both ends', () => {
    expect(moveWindow([0, 1000], [300, 500], 50)).toEqual([350, 550]);
    expect(moveWindow([0, 1000], [300, 500], -900)).toEqual([0, 200]);
    expect(moveWindow([0, 1000], [300, 500], 900)).toEqual([800, 1000]);
  });

  it('is no window once the hands on show have become fewer than it held', () => {
    expect(moveWindow([0, 150], [300, 500], 0)).toBeNull();
  });
});

describe('handsToShow', () => {
  it('shows the last hands that were asked for', () => {
    expect(handsToShow([upTo(800), upTo(600)], 100, false)).toEqual({ hands: [700, 800], last: 100 });
  });

  it('shows every hand when fewer were played, and the whole way during a replay', () => {
    expect(handsToShow([upTo(80)], 100, false)).toEqual({ hands: [0, 80], last: 0 });
    expect(handsToShow([upTo(800)], 100, true)).toEqual({ hands: [0, 800], last: 100 });
  });

  it('starts at the first hand of the first model, one hand before the end at the latest', () => {
    expect(handsToShow([upTo(800, 200), upTo(800, 300)], 0, false).hands).toEqual([200, 800]);
    expect(handsToShow([upTo(500, 500)], 0, false).hands).toEqual([499, 500]);
  });

  it('has one hand to show without a model', () => {
    expect(handsToShow([], 100, false)).toEqual({ hands: [0, 1], last: 0 });
  });
});

describe('the window of a replay', () => {
  const lines = [upTo(1000), upTo(400)];

  it('shows the range asked for, else four tenths of the hands and no fewer than 100', () => {
    expect([replaySpan([0, 1000], 100), replaySpan([0, 1000], 0), replaySpan([0, 50], 0)]).toEqual([100, 400, 100]);
    expect([replayStart([0, 1000], 400), replayStart([0, 60], 100), replayStart([0, 6000], 100)]).toEqual([67, 10, 100]);
  });

  it('opens on the first stretch, widens as hands are played and then follows them', () => {
    expect(replayWindow(lines, 0, 0, 400, 60)).toEqual([0, 60]);
    expect(replayWindow(lines, 0, 160, 400, 60)).toEqual([25, 160]);
    expect(replayWindow(lines, 0, 900, 400, 60)).toEqual([500, 900]);
  });

  it('ends where the last line ends', () => {
    expect(replayWindow(lines, 0, 5000, 400, 60)).toEqual([600, 1000]);
    expect(replayWindow([upTo(400)], 0, 900, 100, 60)).toEqual([300, 400]);
  });

  it('stays on the first stretch without a model', () => {
    expect(replayWindow([], 0, 900, 400, 60)).toEqual([0, 60]);
  });
});
