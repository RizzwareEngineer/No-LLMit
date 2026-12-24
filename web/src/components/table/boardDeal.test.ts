import { describe, expect, it } from 'vitest';
import { BOARD_MS, type BoardRun, boardAfter, boardAt, boardFrame, boardSounds, dealSteps, settledBoard, stepTo, stepsEnd, streetSteps, streetsBetween } from './boardDeal';

describe('board deal', () => {
  it('lands the flop as three cards turned together, then one card for the turn and one for the river', () => {
    expect(streetsBetween(0, 5)).toEqual([[0, 3], [3, 4], [4, 5]]);
    expect(streetsBetween(3, 5)).toEqual([[3, 4], [4, 5]]);
    expect(dealSteps(0, 5, 0).filter(s => s.kind === 'flip').map(s => s.slots)).toEqual([[0, 1, 2], [3], [4]]);
  });

  it('never shows a card the engine has not sent, however far the deal of a whole board has run', () => {
    const steps = dealSteps(0, 5, 0);
    for (const sent of [3, 4]) {
      for (let t = -1; t <= stepsEnd(steps) + 10; t += 10) expect(boardAt(sent, 0, steps, t).slots.slice(sent), `${sent} sent at ${t} ms`).toEqual(Array(5 - sent).fill('hidden'));
    }
    expect(boardAt(3, 0, steps, 99999).slots).toEqual(['up', 'up', 'up', 'hidden', 'hidden']);
    expect(boardAt(5, 0, steps, 99999)).toMatchObject({ slots: ['up', 'up', 'up', 'up', 'up'] });
  });

  it('shows a settled board at once', () => {
    expect(boardAt(4, 4, [], 0)).toEqual({ slots: ['up', 'up', 'up', 'up', 'hidden'], flipping: false, turning: [] });
    expect(boardAt(4, 3, streetSteps(3, 4, 100), 0).slots).toEqual(['up', 'up', 'up', 'hidden', 'hidden']);
  });
});

describe('the deal of the board through a hand', () => {
  const FLOP = ['5d', 'Kh', 'Ts'], TURN = [...FLOP, '2c'], RIVER = [...TURN, '9s'];
  const arrive = (run: BoardRun, cards: string[], more: { hand?: string; animate?: boolean; ended?: boolean } = {}) => boardAfter(run, { kind: 'cards', hand: 'a', cards, animate: true, ended: false, ...more });
  const start = (run: BoardRun, at: number) => boardAfter(run, { kind: 'start', at });
  const tick = (run: BoardRun, at: number) => boardAfter(run, { kind: 'tick', at });
  const slots = (run: BoardRun) => boardFrame(run).slots.join(' ');
  const empty = settledBoard('a', []);

  it('hides a new street until its deal starts, turns it, and is settled at its end', () => {
    const come = arrive(empty, FLOP);
    expect(slots(come)).toBe('hidden hidden hidden hidden hidden');
    expect(boardFrame(come).dealing).toBe(true);
    const dealt = start(come, 1000);
    expect(slots(tick(dealt, 1000 + BOARD_MS.settle))).toBe('flying hidden hidden hidden hidden');
    const over = tick(dealt, stepsEnd(dealt.steps));
    expect(boardFrame(over)).toMatchObject({ dealing: false, flipping: false });
    expect(tick(over, 9999)).toMatchObject({ steps: [], settled: 3 });
    expect(arrive(over, over.cards), 'nothing new').toBe(over);
  });

  it('takes every step on a page that is seen, also when its timer rings early or late, and skips to now on one that is not', () => {
    expect([99.6, 100, 5000].map(wall => stepTo(100, wall, false))).toEqual([100, 100, 100]);
    expect([99.6, 100, 5000].map(wall => stepTo(100, wall, true))).toEqual([100, 100, 5000]);
  });

  it('deals a street that comes during a deal after it, and both when they come at once', () => {
    const flop = start(arrive(empty, FLOP), 0), flopEnds = stepsEnd(flop.steps);
    const both = start(arrive(tick(flop, 100), TURN), 200);
    expect(both.steps[flop.steps.length].at).toBe(flopEnds + BOARD_MS.street + BOARD_MS.settle);
    expect(arrive(arrive(empty, FLOP), TURN).queued).toEqual([0, 4]);
    expect(start(arrive(empty, RIVER), 0).steps.filter(s => s.kind === 'flip').map(s => s.slots)).toEqual([[0, 1, 2], [3], [4]]);
  });

  it('stands at once with reduced motion, which is heard, and for another hand, other cards or the end of the hand, which are not', () => {
    const dealing = start(arrive(empty, FLOP), 0);
    expect(arrive(empty, FLOP, { animate: false })).toMatchObject({ settled: 3, instantDeals: 1 });
    for (const run of [arrive(dealing, TURN, { hand: 'b' }), arrive(dealing, ['Ah', 'Kh', 'Ts', '2c']), arrive(dealing, TURN, { ended: true })]) expect(run).toMatchObject({ settled: 4, steps: [], queued: null, instantDeals: 0 });
    expect(arrive(dealing, dealing.cards, { ended: true }).steps, 'the hand ends during the deal').toEqual([]);
    const done = settledBoard('a', FLOP);
    expect(arrive(done, done.cards, { ended: true })).toBe(done);
  });

  it('is heard once for each card that lands and once for the turn', () => {
    const steps = dealSteps(0, 3, 0);
    expect(boardSounds(steps, 0, stepsEnd(steps))).toEqual(['deal', 'deal', 'deal', 'flip']);
    expect(boardSounds(steps, steps[0].land, steps[0].land + 1)).toEqual([]);
    expect(boardSounds(steps, steps[0].land - 1, steps[0].land)).toEqual(['deal']);
  });
});
