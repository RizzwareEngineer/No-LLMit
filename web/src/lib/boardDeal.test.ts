import { describe, expect, it } from 'vitest';
import { boardAt, dealSteps, stepsEnd, streetSteps, streetsBetween } from './boardDeal';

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
