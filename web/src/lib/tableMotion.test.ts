import { describe, expect, it } from 'vitest';
import {
  CARD_FLIGHT, DEAL_STAGGER, type MotionFrame, SHUFFLE_CLEAR_MS, type ShownAt, animationsFor, dealOrder, dealStart, entryOnView, firstHandOf,
  type ViewReason, holeCardsDealt, motionFrame, reasonWholeOf, shownAtOf, shuffleHand, shuffleWait, viewReasonOf, winnersKey,
} from './tableMotion';

type Seat = { id: string; stack: number; currentBet: number };
const seats = (...s: [number, number][]): Seat[] => s.map(([stack, currentBet], i) => ({ id: `p${i}`, stack, currentBet }));
const frame = (view: string | null | undefined, hand: number, players: Seat[], board = 0, winners = ''): MotionFrame => motionFrame(view, hand, players, board, winners);
const events = (prev: MotionFrame | null, next: MotionFrame) => {
  const a = animationsFor(prev, next);
  if (a.kind !== 'events') throw new Error(`no events: ${a.kind}`);
  return a;
};

describe('what a view change animates', () => {
  it('animates nothing for the first state a table shows', () => {
    expect(animationsFor(null, frame('a', 7, seats([100, 0])))).toEqual({ kind: 'none' });
  });

  it('animates nothing while the table has no seats', () => {
    expect(animationsFor(frame('a', 7, seats([100, 0])), frame('a', 8, []))).toEqual({ kind: 'none' });
  });

  it('adopts another table silently: no deal, no chips, no showdown', () => {
    const before = frame('5-10-200bb', 7, seats([100, 0], [90, 10]));
    const other = frame('1-2-100bb', 40, seats([50, 2], [30, 0]), 3, '40:0');
    expect(animationsFor(before, other)).toEqual({ kind: 'adopt' });
  });

  it('adopts the table a zoom out leaves for the overview silently too', () => {
    expect(animationsFor(frame('a', 7, seats([100, 0])), frame(null, 8, seats([100, 0])))).toEqual({ kind: 'adopt' });
    expect(animationsFor(frame(undefined, 7, seats([100, 0])), frame('a', 8, seats([100, 0])))).toEqual({ kind: 'adopt' });
  });

  it('animates only the events that arrive after the view change', () => {
    const before = frame('a', 7, seats([100, 0], [100, 0]));
    const adopted = frame('b', 12, seats([95, 5], [90, 10]));
    expect(animationsFor(before, adopted).kind).toBe('adopt');
    const next = frame('b', 13, seats([95, 5], [90, 10]));
    expect(events(adopted, next)).toMatchObject({ newHand: true, deal: true });
  });
});

describe('what a new state on the same table animates', () => {
  it('deals a new hand on the same table', () => {
    expect(events(frame('a', 7, seats([100, 0], [100, 0])), frame('a', 8, seats([95, 5], [90, 10])))).toEqual({
      kind: 'events', newHand: true, deal: true, boardCard: false, chipsOut: ['p0', 'p1'], betsToPot: [], showdown: false,
    });
  });

  it("deals nothing for the session's first hand", () => {
    expect(events(frame('a', 0, seats([100, 0])), frame('a', 1, seats([100, 0])))).toMatchObject({ newHand: true, deal: false });
  });

  it('deals without the overview too, where the view stays undefined', () => {
    expect(events(frame(undefined, 3, seats([100, 0])), frame(undefined, 4, seats([100, 0])))).toMatchObject({ newHand: true, deal: true });
  });

  it('sounds a board card when the board grows within the hand, and not when it shrinks', () => {
    expect(events(frame('a', 7, seats([100, 0]), 0), frame('a', 7, seats([100, 0]), 3)).boardCard).toBe(true);
    expect(events(frame('a', 7, seats([100, 0]), 3), frame('a', 7, seats([100, 0]), 3)).boardCard).toBe(false);
    expect(events(frame('a', 7, seats([100, 0]), 5), frame('a', 8, seats([100, 0]), 0)).boardCard).toBe(false);
  });

  it('tosses chips from a seat whose stack went down', () => {
    const a = events(frame('a', 7, seats([100, 0], [100, 0])), frame('a', 7, seats([100, 0], [80, 20])));
    expect(a.chipsOut).toEqual(['p1']);
    expect(a.betsToPot).toEqual([]);
  });

  it('tosses nothing from a seat whose stack went up or that just sat down', () => {
    const prev = frame('a', 7, seats([100, 0]));
    const next = motionFrame('a', 7, [{ id: 'p0', stack: 120, currentBet: 0 }, { id: 'new', stack: 50, currentBet: 0 }], 0, '');
    expect(events(prev, next).chipsOut).toEqual([]);
  });

  it('posts the blinds of a new hand as chips out of the seats with a bet', () => {
    expect(events(frame('a', 7, seats([100, 0], [100, 0], [100, 0])), frame('a', 8, seats([95, 5], [90, 10], [100, 0]))).chipsOut).toEqual(['p0', 'p1']);
  });

  it('sweeps the bets into the pot when a street closes', () => {
    const a = events(frame('a', 7, seats([80, 20], [80, 20], [100, 0])), frame('a', 7, seats([80, 0], [80, 0], [100, 0]), 3));
    expect(a.betsToPot).toEqual(['p0', 'p1']);
    expect(a.chipsOut).toEqual([]);
  });

  it('sweeps nothing while a bet is still out, or when no bet was out', () => {
    expect(events(frame('a', 7, seats([80, 20], [100, 0])), frame('a', 7, seats([80, 20], [80, 20]))).betsToPot).toEqual([]);
    expect(events(frame('a', 7, seats([100, 0], [100, 0])), frame('a', 7, seats([100, 0], [100, 0]))).betsToPot).toEqual([]);
    expect(events(frame('a', 7, seats([80, 20], [80, 20])), frame('a', 7, seats([80, 0], [60, 20]))).betsToPot).toEqual([]);
  });

  it('sweeps nothing on a new hand', () => {
    expect(events(frame('a', 7, seats([80, 20], [80, 20])), frame('a', 8, seats([100, 0], [100, 0]))).betsToPot).toEqual([]);
  });

  it('pays a showdown once, when its winners first show', () => {
    const before = frame('a', 7, seats([100, 0]), 5, '');
    const won = frame('a', 7, seats([100, 0]), 5, winnersKey(7, [0]));
    expect(events(before, won).showdown).toBe(true);
    expect(events(won, won).showdown).toBe(false);
    expect(events(won, frame('a', 7, seats([100, 0]), 5, '')).showdown).toBe(false);
  });

  it('keys the winners by hand and seats, and none by nothing', () => {
    expect(winnersKey(7, [0, 3])).toBe('7:0,3');
    expect(winnersKey(7, [])).toBe('');
  });

  it('takes each seat by its id, stack and bet', () => {
    expect(motionFrame('a', 3, seats([100, 5], [90, 0]), 4, 'w')).toEqual({ view: 'a', hand: 3, ids: ['p0', 'p1'], stacks: { p0: 100, p1: 90 }, bets: { p0: 5, p1: 0 }, board: 4, winners: 'w' });
  });
});

describe('the deal', () => {
  const ring = (button: number, n = 4) => Array.from({ length: n }, (_, i) => ({ isButton: i === button }));

  it('gives the seat left of the button the first card', () => {
    expect([0, 1, 2, 3].map(i => dealOrder(ring(1), i))).toEqual([2, 3, 0, 1]);
    expect([0, 1, 2, 3].map(i => dealOrder(ring(3), i))).toEqual([0, 1, 2, 3]);
  });

  it('reads no button as seat 0 holding it', () => {
    expect([0, 1, 2].map(i => dealOrder([{ isButton: false }, { isButton: false }, { isButton: false }], i))).toEqual([2, 0, 1]);
  });

  it('pitches one card to each seat, then the second, a stagger apart', () => {
    expect(dealStart(ring(0), 1, 0)).toBe(0);
    expect(dealStart(ring(0), 0, 0)).toBeCloseTo(3 * DEAL_STAGGER);
    expect(dealStart(ring(0), 1, 1)).toBeCloseTo(4 * DEAL_STAGGER);
    expect(DEAL_STAGGER).toBe(0.14);
    expect(CARD_FLIGHT).toBe(0.28);
  });
});

describe('the hole cards a seat shows', () => {
  const base = { reduce: false, still: false, firstHand: 3, hand: 5, shownAtHand: 0 };

  it('deals a hand that starts while watching', () => {
    expect(holeCardsDealt(base)).toEqual({ switched: false, dealt: true });
  });

  it("shows the session's first hand as it stands", () => {
    expect(holeCardsDealt({ ...base, hand: 3 }).dealt).toBe(false);
    expect(holeCardsDealt({ ...base, firstHand: 0 }).dealt).toBe(false);
  });

  it('shows the hand a view change or layout switch brought as it stands, and deals the next one', () => {
    expect(holeCardsDealt({ ...base, shownAtHand: 5 })).toEqual({ switched: true, dealt: false });
    expect(holeCardsDealt({ ...base, hand: 6, shownAtHand: 5 })).toEqual({ switched: false, dealt: true });
    expect(holeCardsDealt({ ...base, hand: 0, shownAtHand: 0 }).switched, 'nothing noted yet: no switch').toBe(false);
  });

  it('deals nothing with reduced motion or on a small copy', () => {
    expect(holeCardsDealt({ ...base, reduce: true }).dealt).toBe(false);
    expect(holeCardsDealt({ ...base, still: true }).dealt).toBe(false);
    expect(holeCardsDealt({ ...base, reduce: null }).dealt).toBe(true);
  });

  it('notes the first hand once there are seats and a hand number, then keeps it', () => {
    expect(firstHandOf(0, 4, 9)).toBe(4);
    expect(firstHandOf(0, 0, 9)).toBe(0);
    expect(firstHandOf(0, 4, 0)).toBe(0);
    expect(firstHandOf(4, 9, 9)).toBe(4);
  });

  it('notes the hand on screen when the view or the layout changes, and keeps the same note otherwise', () => {
    const at: ShownAt<string | null> = { mounted: 'desk', view: 'a', hand: 0 };
    expect(shownAtOf(at, 'desk', 'a', 9)).toBe(at);
    expect(shownAtOf(at, 'desk', 'b', 9)).toEqual({ mounted: 'desk', view: 'b', hand: 9 });
    expect(shownAtOf(at, 'phone', 'a', 9)).toEqual({ mounted: 'phone', view: 'a', hand: 9 });
  });

  it('walks a view change then the next hand: the adopted hand shows as it stands, the next is dealt', () => {
    let shownAt: ShownAt<string> = { mounted: 'desk', view: 'a', hand: 0 }, first = 0;
    const step = (view: string, hand: number) => {
      first = firstHandOf(first, hand, 9);
      shownAt = shownAtOf(shownAt, 'desk', view, hand);
      return holeCardsDealt({ reduce: false, still: false, firstHand: first, hand, shownAtHand: shownAt.hand }).dealt;
    };
    expect([step('a', 10), step('a', 11), step('b', 40), step('b', 41), step('a', 12)]).toEqual([false, true, false, true, false]);
  });
});

describe('the shuffle between hands', () => {
  it('starts from the hand the countdown is for', () => {
    expect(shuffleHand(null, undefined, 8, 50_000, false)).toBe(8);
  });

  it('starts none without a deal time or under a notice', () => {
    expect(shuffleHand(null, undefined, 8, null, false)).toBe(0);
    expect(shuffleHand(null, undefined, 8, 50_000, true)).toBe(0);
  });

  it('starts none for a pause that was under way when the table came into view', () => {
    const entry = entryOnView(null, 'b', true, 8);
    expect(entry).toEqual({ view: 'b', hand: 8 });
    expect(shuffleHand(entry, 'b', 8, 50_000, false)).toBe(0);
    expect(shuffleHand(entry, 'b', 9, 50_000, false)).toBe(9);
  });

  it('notes a table that came into view mid-hand as hand 0, so its own pause shuffles', () => {
    const entry = entryOnView(null, 'b', false, 8);
    expect(entry).toEqual({ view: 'b', hand: 0 });
    expect(shuffleHand(entry, 'b', 8, 50_000, false)).toBe(8);
  });

  it('keeps the note while the view stays, and notes nothing without the overview', () => {
    const entry = { view: 'b', hand: 8 };
    expect(entryOnView(entry, 'b', true, 9)).toBe(entry);
    expect(entryOnView(null, undefined, true, 9)).toBeNull();
    expect(entryOnView(entry, undefined, true, 9), 'the overview off: the note stays').toBe(entry);
    expect(shuffleHand(null, 'b', 8, 50_000, false)).toBe(8);
    expect(shuffleHand({ view: 'a', hand: 8 }, 'b', 8, 50_000, false), 'a note of another table').toBe(8);
    expect(shuffleHand({ view: undefined, hand: 8 }, undefined, 8, 50_000, false)).toBe(8);
  });

  it('starts the riffle so that it ends 1.1 s before the deal', () => {
    expect(SHUFFLE_CLEAR_MS).toBe(1100);
    expect(shuffleWait(10_000, 4_000, 0.9)).toBe(4_000);
    expect(shuffleWait(10_000, 9_000, 0.9)).toBeLessThan(0);
    expect(shuffleWait(null, 0, 0.9)).toBe(-1);
  });
});

describe("the reason a view change lands on", () => {
  it('draws the reason already on screen whole after a view change, and types one that arrives later', () => {
    let seen: ViewReason = { key: 'a', reason: null };
    seen = viewReasonOf(seen, true, 'b', true, '4:2|fold');
    expect(seen).toEqual({ key: 'b', reason: '4:2|fold' });
    expect(reasonWholeOf(seen, true, 'b', '4:2|fold')).toBe(true);
    expect(reasonWholeOf(seen, true, 'b', '4:3|call')).toBe(false);
  });

  it('types the reason when the stage changed table without an animation (a load of ?t)', () => {
    const seen = viewReasonOf({ key: null, reason: null }, true, 'b', false, '4:2|fold');
    expect(seen).toEqual({ key: 'b', reason: null });
    expect(reasonWholeOf(seen, true, 'b', '4:2|fold')).toBe(false);
  });

  it('keeps the note while the stage stays, and never draws whole without the overview or a reason', () => {
    const seen = { key: 'b', reason: '4:2|fold' };
    expect(viewReasonOf(seen, true, 'b', true, '4:3|call')).toBe(seen);
    expect(viewReasonOf(seen, false, 'c', true, '4:3|call')).toBe(seen);
    expect(reasonWholeOf(seen, false, 'b', '4:2|fold')).toBe(false);
    expect(reasonWholeOf({ key: 'b', reason: '' }, true, 'b', '')).toBe(false);
    expect(reasonWholeOf(seen, true, 'c', '4:2|fold')).toBe(false);
  });
});
