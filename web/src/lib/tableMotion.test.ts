import { describe, expect, it } from 'vitest';
import {
  type Arrival, CARD_FLIGHT, DEAL_STAGGER, type MotionFrame, SHUFFLE_CLEAR_MS, type ShownAt, type ShuffleFrame, type ShuffleMemo, type Surface, animationsFor, arrivalOf, dealOrder, dealStart, firstHandOf,
  type ViewReason, holeCardsDealt, motionFrame, reasonWholeOf, shownAtOf, shuffleOf, shuffleWait, viewReasonOf, winnersKey,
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
    const at: ShownAt<string | null> = { mounted: 'desk', view: 'a', epoch: 1, hand: 0 };
    expect(shownAtOf(at, 'desk', 'a', 1, 9)).toBe(at);
    expect(shownAtOf(at, 'desk', 'b', 1, 9)).toEqual({ mounted: 'desk', view: 'b', epoch: 1, hand: 9 });
    expect(shownAtOf(at, 'phone', 'a', 1, 9)).toEqual({ mounted: 'phone', view: 'a', epoch: 1, hand: 9 });
  });

  it('notes the hand a reconnect brought like a view change, so its cards show as they stand', () => {
    const at: ShownAt<string> = { mounted: 'desk', view: 'a', epoch: 1, hand: 4 };
    const after = shownAtOf(at, 'desk', 'a', 2, 7);
    expect(after).toEqual({ mounted: 'desk', view: 'a', epoch: 2, hand: 7 });
    expect(holeCardsDealt({ reduce: false, still: false, firstHand: 3, hand: 7, shownAtHand: after.hand }).dealt).toBe(false);
    expect(holeCardsDealt({ reduce: false, still: false, firstHand: 3, hand: 8, shownAtHand: after.hand }).dealt).toBe(true);
  });

  it('walks a view change then the next hand: the adopted hand shows as it stands, the next is dealt', () => {
    let shownAt: ShownAt<string> = { mounted: 'desk', view: 'a', epoch: 1, hand: 0 }, first = 0;
    const step = (view: string, hand: number) => {
      first = firstHandOf(first, hand, 9);
      shownAt = shownAtOf(shownAt, 'desk', view, 1, hand);
      return holeCardsDealt({ reduce: false, still: false, firstHand: first, hand, shownAtHand: shownAt.hand }).dealt;
    };
    expect([step('a', 10), step('a', 11), step('b', 40), step('b', 41), step('a', 12)]).toEqual([false, true, false, true, false]);
  });
});

describe('the shuffle between hands', () => {
  type Step = { hand: number; ended?: boolean; view?: string | null; arrival?: Arrival; surface?: Surface; onScreen?: boolean; notice?: boolean; dealAt?: number | null };
  const at = (s: Step): ShuffleFrame => ({ view: s.view === undefined ? 't' : s.view, hand: s.hand, ended: !!s.ended, dealAt: s.dealAt === undefined ? (s.ended ? 50_000 : null) : s.dealAt, notice: !!s.notice, onScreen: s.onScreen ?? true, reduce: false });
  const walk = (steps: Step[]) => {
    let memo: ShuffleMemo | null = null;
    return steps.map(s => {
      const r = shuffleOf(memo, at(s), s.surface ?? 'table', s.arrival ?? (memo ? 'live' : 'load'));
      memo = r.memo;
      return r.hand;
    });
  };
  const shuffled = (steps: Step[]) => walk(steps).filter(Boolean);

  it('plays between two hands on a full-size table watched since before the previous hand ended', () => {
    expect(walk([{ hand: 7 }, { hand: 7, ended: true }, { hand: 8 }, { hand: 8, ended: true }, { hand: 9 }])).toEqual([0, 0, 0, 8, 0]);
  });

  it('plays none at the end of the hand the page loaded into, mid-hand or between hands', () => {
    expect(shuffled([{ hand: 7 }, { hand: 7, ended: true }])).toEqual([]);
    expect(shuffled([{ hand: 7, ended: true }, { hand: 7, ended: true }])).toEqual([]);
    expect(shuffled([{ hand: 7, ended: true }, { hand: 8 }, { hand: 8, ended: true }]), 'the first hand watched whole').toEqual([8]);
  });

  it('plays none on a reload, which is a load again, mid-hand or between hands', () => {
    const reload = (s: Step[]) => shuffled([{ hand: 6 }, { hand: 6, ended: true }, { hand: 7 }, ...s]);
    expect(reload([{ hand: 7, arrival: 'load' }, { hand: 7, ended: true }])).toEqual([]);
    expect(reload([{ hand: 7, ended: true, arrival: 'load' }])).toEqual([]);
    expect(shuffled([{ hand: 7, ended: true, arrival: 'load' }])).toEqual([]);
  });

  it("never plays on the overview's small tables nor on the About screen's table, over any number of hands", () => {
    for (const surface of ['small', 'about'] as const)
      expect(shuffled([6, 7, 8, 9].flatMap(hand => [{ hand, surface }, { hand, ended: true, surface }])), surface).toEqual([]);
  });

  it('plays none for the Table screen while the Stats or About screen is in view, nor when scrolled back during a pause', () => {
    expect(shuffled([{ hand: 7 }, { hand: 8 }, { hand: 8, onScreen: false }, { hand: 8, ended: true, onScreen: false }, { hand: 8, ended: true, arrival: 'shown' }])).toEqual([]);
  });

  it('with reduced motion asked for, sounds the shuffle at the same moment and draws no riffled deck', () => {
    let memo: ShuffleMemo | null = null;
    const out = [{ hand: 7 }, { hand: 8 }, { hand: 8, ended: true }].map((s, i) => { const r = shuffleOf(memo, { ...at(s), reduce: true }, 'table', i ? 'live' : 'load'); memo = r.memo; return [r.hand, r.deck]; });
    expect(out).toEqual([[0, false], [0, false], [8, false]]);
    expect(shuffleOf(null, at({ hand: 8, ended: true }), 'table', 'live').deck, 'never without a shuffle').toBe(false);
  });

  it('plays none at the first hand change after a table is opened from the overview, the d-pad or the centre button', () => {
    expect(walk([{ hand: 3, view: null }, { hand: 7, view: 'b' }, { hand: 7, ended: true, view: 'b' }, { hand: 8, view: 'b' }, { hand: 8, ended: true, view: 'b' }])).toEqual([0, 0, 0, 0, 8]);
    expect(walk([{ hand: 3, view: 'a' }, { hand: 3, ended: true, view: 'a' }, { hand: 9, ended: true, view: 'b' }, { hand: 10, view: 'b' }, { hand: 10, ended: true, view: 'b' }]), 'arrived during a pause').toEqual([0, 0, 0, 0, 10]);
    expect(shuffled([{ hand: 3, view: 'a' }, { hand: 4, view: 'a' }, { hand: 5, view: 'b' }, { hand: 5, ended: true, view: 'a' }]), 'back on the first table').toEqual([]);
  });

  it('plays none on a reconnect, and the first hand watched whole after it plays', () => {
    expect(walk([{ hand: 7 }, { hand: 8 }, { hand: 8, ended: true, arrival: 'reconnect' }, { hand: 9 }, { hand: 9, ended: true }])).toEqual([0, 0, 0, 0, 9]);
    expect(shuffled([{ hand: 7 }, { hand: 8 }, { hand: 8, arrival: 'reconnect' }, { hand: 8, ended: true }])).toEqual([]);
  });

  it('plays none when the tab is shown again or the table scrolls back into view, before a hand watched whole', () => {
    expect(shuffled([{ hand: 7 }, { hand: 8 }, { hand: 8, onScreen: false }, { hand: 8, ended: true, arrival: 'shown' }])).toEqual([]);
    expect(shuffled([{ hand: 7 }, { hand: 8 }, { hand: 8, ended: true, onScreen: false }, { hand: 8, ended: true, arrival: 'shown' }])).toEqual([]);
    expect(walk([{ hand: 7 }, { hand: 8, onScreen: false }, { hand: 8, arrival: 'shown' }, { hand: 9 }, { hand: 9, ended: true }])).toEqual([0, 0, 0, 0, 9]);
  });

  it('plays none without a deal time, under a notice, off screen, or before the first hand', () => {
    expect(shuffled([{ hand: 7 }, { hand: 8 }, { hand: 8, ended: true, dealAt: null }])).toEqual([]);
    expect(shuffled([{ hand: 7 }, { hand: 8 }, { hand: 8, ended: true, notice: true }])).toEqual([]);
    expect(shuffled([{ hand: 7 }, { hand: 8 }, { hand: 8, ended: true, onScreen: false }])).toEqual([]);
    expect(shuffled([{ hand: 0, arrival: 'live' }, { hand: 0, ended: true }])).toEqual([]);
  });

  it('plays for the same pause each time it is asked, so a repeat state keeps one shuffle', () => {
    expect(walk([{ hand: 7 }, { hand: 8 }, { hand: 8, ended: true }, { hand: 8, ended: true }])).toEqual([0, 0, 8, 8]);
  });

  it('names each pause by its table and hand, so another table at the same hand number gets its own shuffle', () => {
    const a = shuffleOf({ view: 'a', from: 2 }, at({ hand: 2, ended: true, view: 'a' }), 'table', 'live');
    const b = shuffleOf({ view: 'b', from: 2 }, at({ hand: 2, ended: true, view: 'b' }), 'table', 'live');
    expect([a.at, b.at]).toEqual(['a#2', 'b#2']);
    expect(shuffleOf({ view: 'a', from: 2 }, at({ hand: 2, view: 'a' }), 'table', 'live').at, 'no pause, no name').toBe('');
  });

  it('names how a state arrived: the first a load, a new stream a reconnect, after being away shown, else live', () => {
    expect(arrivalOf(false, true, true)).toBe('load');
    expect(arrivalOf(true, true, true)).toBe('reconnect');
    expect(arrivalOf(true, false, true)).toBe('shown');
    expect(arrivalOf(true, false, false)).toBe('live');
  });

  it('starts the riffle so that it ends 1.1 s before the deal', () => {
    expect(SHUFFLE_CLEAR_MS).toBe(1100);
    expect(shuffleWait(10_000, 4_000, 0.9)).toBe(4_000);
    expect(shuffleWait(10_000, 9_000, 0.9)).toBeLessThan(0);
    expect(shuffleWait(null, 0, 0.9)).toBe(-1);
  });
});

describe('deals and chip flights on a load, a reconnect or the tab shown again', () => {
  it('replays nothing a reconnect brought, even a new hand, and animates what comes live after it', () => {
    const before = frame('a', 7, seats([100, 0], [100, 0]));
    const back = frame('a', 9, seats([95, 5], [90, 10]));
    expect(animationsFor(before, back, 'reconnect')).toEqual({ kind: 'adopt' });
    expect(animationsFor(back, frame('a', 10, seats([95, 5], [90, 10])), 'live')).toMatchObject({ kind: 'events', deal: true });
  });

  it('animates nothing on a load, and a state seen while away is already the one compared against', () => {
    expect(animationsFor(null, frame('a', 9, seats([100, 0])), 'load')).toEqual({ kind: 'none' });
    expect(animationsFor(frame('a', 7, seats([100, 0])), frame('a', 9, seats([100, 0])), 'load')).toEqual({ kind: 'adopt' });
    expect(animationsFor(frame('a', 9, seats([100, 0])), frame('a', 9, seats([100, 0])), 'shown')).toMatchObject({ kind: 'events', newHand: false, chipsOut: [] });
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
