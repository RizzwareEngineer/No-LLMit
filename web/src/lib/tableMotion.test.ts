import { describe, expect, it } from 'vitest';
import {
  type Arrival, type MotionFrame, type ShownAt, type ShuffleFrame, type ShuffleMemo, type Surface, animationsFor, arrivalOf, firstHandOf,
  type ViewReason, type Deck, type DeckChange, type DeckTable, NO_DECK, dealOrder, deckAfter, deckNext, deckOf, holeCardsDealt, motionFrame, reasonWholeOf, shownAtOf, shuffleOf, viewReasonOf, winnersKey,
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
  it('animates nothing for the first state a table shows, nor while the table has no seats', () => {
    expect(animationsFor(null, frame('a', 7, seats([100, 0])))).toEqual({ kind: 'none' });
    expect(animationsFor(frame('a', 7, seats([100, 0])), frame('a', 8, []))).toEqual({ kind: 'none' });
  });

  it('adopts another table, and the table a zoom out leaves for the overview, silently: no deal, no chips, no showdown', () => {
    const before = frame('5-10-200bb', 7, seats([100, 0], [90, 10]));
    const other = frame('1-2-200bb', 40, seats([50, 2], [30, 0]), 3, '40:0');
    expect(animationsFor(before, other)).toEqual({ kind: 'adopt' });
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
  it("deals a new hand on the same table, without the overview too, but not the session's first hand, and sounds a board card only when the board grows within the hand", () => {
    expect(events(frame('a', 7, seats([100, 0], [100, 0])), frame('a', 8, seats([95, 5], [90, 10])))).toEqual({
      kind: 'events', newHand: true, deal: true, boardCard: false, chipsOut: ['p0', 'p1'], pushes: [], betsToPot: [], showdown: false,
    });
    expect(events(frame('a', 0, seats([100, 0])), frame('a', 1, seats([100, 0])))).toMatchObject({ newHand: true, deal: false });
    expect(events(frame(undefined, 3, seats([100, 0])), frame(undefined, 4, seats([100, 0])))).toMatchObject({ newHand: true, deal: true });
    expect(events(frame('a', 7, seats([100, 0]), 0), frame('a', 7, seats([100, 0]), 3)).boardCard).toBe(true);
    expect(events(frame('a', 7, seats([100, 0]), 3), frame('a', 7, seats([100, 0]), 3)).boardCard).toBe(false);
    expect(events(frame('a', 7, seats([100, 0]), 5), frame('a', 8, seats([100, 0]), 0)).boardCard).toBe(false);
  });

  it('tosses chips from a seat whose stack went down, and none from a seat whose stack went up or that just sat down', () => {
    const a = events(frame('a', 7, seats([100, 0], [100, 0])), frame('a', 7, seats([100, 0], [80, 20])));
    expect(a.chipsOut).toEqual(['p1']);
    expect(a.betsToPot).toEqual([]);
    const next = motionFrame('a', 7, [{ id: 'p0', stack: 120, currentBet: 0 }, { id: 'new', stack: 50, currentBet: 0 }], 0, '');
    expect(events(frame('a', 7, seats([100, 0])), next).chipsOut).toEqual([]);
  });

  it('pushes a whole stack as one all-in, and tosses every other bet as before', () => {
    const was = motionFrame('a', 7, [{ id: 'p0', stack: 300, currentBet: 0, status: 'active' }, { id: 'p1', stack: 500, currentBet: 0, status: 'active' }], 0, '');
    const shove = motionFrame('a', 7, [{ id: 'p0', stack: 0, currentBet: 300, status: 'all-in' }, { id: 'p1', stack: 500, currentBet: 0, status: 'active' }], 0, '');
    expect(shove.allIn).toEqual(['p0']);
    expect(events(was, shove)).toMatchObject({ pushes: ['p0'], chipsOut: [] });
    const call = motionFrame('a', 7, [{ id: 'p0', stack: 0, currentBet: 300, status: 'all-in' }, { id: 'p1', stack: 200, currentBet: 300, status: 'active' }], 0, '');
    expect(events(shove, call)).toMatchObject({ pushes: [], chipsOut: ['p1'] });
    const callAllIn = motionFrame('a', 7, [{ id: 'p0', stack: 0, currentBet: 300, status: 'all-in' }, { id: 'p1', stack: 0, currentBet: 500, status: 'all-in' }], 0, '');
    expect(events(shove, callAllIn)).toMatchObject({ pushes: ['p1'], chipsOut: [] });
    expect(events(callAllIn, callAllIn)).toMatchObject({ pushes: [], chipsOut: [] });
  });

  it('sweeps the bets into the pot when a street closes, and nothing while a bet is still out, when no bet was out, or on a new hand', () => {
    const a = events(frame('a', 7, seats([80, 20], [80, 20], [100, 0])), frame('a', 7, seats([80, 0], [80, 0], [100, 0]), 3));
    expect(a.betsToPot).toEqual(['p0', 'p1']);
    expect(a.chipsOut).toEqual([]);
    expect(events(frame('a', 7, seats([80, 20], [100, 0])), frame('a', 7, seats([80, 20], [80, 20]))).betsToPot).toEqual([]);
    expect(events(frame('a', 7, seats([100, 0], [100, 0])), frame('a', 7, seats([100, 0], [100, 0]))).betsToPot).toEqual([]);
    expect(events(frame('a', 7, seats([80, 20], [80, 20])), frame('a', 7, seats([80, 0], [60, 20]))).betsToPot).toEqual([]);
    expect(events(frame('a', 7, seats([80, 20], [80, 20])), frame('a', 8, seats([100, 0], [100, 0]))).betsToPot).toEqual([]);
  });

  it('pays a showdown once, when its winners first show', () => {
    const before = frame('a', 7, seats([100, 0]), 5, '');
    const won = frame('a', 7, seats([100, 0]), 5, winnersKey(7, [0]));
    expect(events(before, won).showdown).toBe(true);
    expect(events(won, won).showdown).toBe(false);
    expect(events(won, frame('a', 7, seats([100, 0]), 5, '')).showdown).toBe(false);
  });
});

describe('the hole cards a seat shows', () => {
  it('are dealt first to the seat after the button, round the table, and last to the button', () => {
    const table = Array.from({ length: 9 }, (_, i) => ({ isButton: i === 3 }));
    expect(table.map((_, i) => dealOrder(table, i))).toEqual([5, 6, 7, 8, 0, 1, 2, 3, 4]);
  });

  it('walks a view change, a reconnect and the next hands: the first hand and a hand brought in show as they stand, the next is dealt, never with reduced motion or on a small copy', () => {
    let shownAt: ShownAt<string> = { mounted: 'desk', view: 'a', epoch: 1, hand: 0 }, first = 0;
    const step = (view: string, hand: number, epoch = 1, reduce: boolean | null = false, still = false) => {
      first = firstHandOf(first, hand, 9);
      shownAt = shownAtOf(shownAt, 'desk', view, epoch, hand);
      return holeCardsDealt({ reduce, still, firstHand: first, hand, shownAtHand: shownAt.hand }).dealt;
    };
    expect([step('a', 10), step('a', 11), step('b', 40), step('b', 41), step('a', 12)]).toEqual([false, true, false, true, false]);
    expect([step('a', 15, 2), step('a', 16, 2)], 'a reconnect brings its hand like a view change').toEqual([false, true]);
    expect([step('a', 17, 2, true), step('a', 18, 2, false, true), step('a', 19, 2, null)]).toEqual([false, false, true]);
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

  it('plays between two hands on a full-size table watched whole since before the previous hand ended, with reduced motion as a sound and no riffled deck', () => {
    expect(walk([{ hand: 7 }, { hand: 7, ended: true }, { hand: 8 }, { hand: 8, ended: true }, { hand: 9 }])).toEqual([0, 0, 0, 8, 0]);
    expect(shuffled([{ hand: 7, ended: true }, { hand: 8 }, { hand: 8, ended: true }]), 'the first hand watched whole after a load').toEqual([8]);
    expect(walk([{ hand: 3, view: null }, { hand: 7, view: 'b' }, { hand: 7, ended: true, view: 'b' }, { hand: 8, view: 'b' }, { hand: 8, ended: true, view: 'b' }]), 'after a table is opened').toEqual([0, 0, 0, 0, 8]);
    expect(walk([{ hand: 3, view: 'a' }, { hand: 3, ended: true, view: 'a' }, { hand: 9, ended: true, view: 'b' }, { hand: 10, view: 'b' }, { hand: 10, ended: true, view: 'b' }]), 'arrived during a pause').toEqual([0, 0, 0, 0, 10]);
    expect(walk([{ hand: 7 }, { hand: 8 }, { hand: 8, ended: true, arrival: 'reconnect' }, { hand: 9 }, { hand: 9, ended: true }]), 'after a reconnect').toEqual([0, 0, 0, 0, 9]);
    expect(walk([{ hand: 7 }, { hand: 8, onScreen: false }, { hand: 8, arrival: 'shown' }, { hand: 9 }, { hand: 9, ended: true }]), 'after the tab is shown again').toEqual([0, 0, 0, 0, 9]);
    let memo: ShuffleMemo | null = null;
    const out = [{ hand: 7 }, { hand: 8 }, { hand: 8, ended: true }].map((s, i) => { const r = shuffleOf(memo, { ...at(s), reduce: true }, 'table', i ? 'live' : 'load'); memo = r.memo; return [r.hand, r.deck]; });
    expect(out).toEqual([[0, false], [0, false], [8, false]]);
    expect(shuffleOf(null, at({ hand: 8, ended: true }), 'table', 'live').deck, 'never without a shuffle').toBe(false);
  });

  it('plays none at the end of a hand the page loaded, reloaded, reconnected, was shown again or switched table into, and names those arrivals', () => {
    expect([arrivalOf(false, true, true), arrivalOf(true, true, true), arrivalOf(true, false, true), arrivalOf(true, false, false)]).toEqual(['load', 'reconnect', 'shown', 'live']);
    expect(shuffled([{ hand: 7 }, { hand: 7, ended: true }])).toEqual([]);
    expect(shuffled([{ hand: 7, ended: true }, { hand: 7, ended: true }])).toEqual([]);
    const reload = (s: Step[]) => shuffled([{ hand: 6 }, { hand: 6, ended: true }, { hand: 7 }, ...s]);
    expect(reload([{ hand: 7, arrival: 'load' }, { hand: 7, ended: true }])).toEqual([]);
    expect(reload([{ hand: 7, ended: true, arrival: 'load' }])).toEqual([]);
    expect(shuffled([{ hand: 7, ended: true, arrival: 'load' }])).toEqual([]);
    expect(shuffled([{ hand: 7 }, { hand: 8 }, { hand: 8, arrival: 'reconnect' }, { hand: 8, ended: true }])).toEqual([]);
    expect(shuffled([{ hand: 7 }, { hand: 8 }, { hand: 8, onScreen: false }, { hand: 8, ended: true, arrival: 'shown' }])).toEqual([]);
    expect(shuffled([{ hand: 7 }, { hand: 8 }, { hand: 8, ended: true, onScreen: false }, { hand: 8, ended: true, arrival: 'shown' }])).toEqual([]);
    expect(shuffled([{ hand: 3, view: 'a' }, { hand: 4, view: 'a' }, { hand: 5, view: 'b' }, { hand: 5, ended: true, view: 'a' }]), 'back on the first table').toEqual([]);
  });

  it("plays none on the overview's small tables or the About table, off screen, under a notice, without a deal time, or before the first hand", () => {
    for (const surface of ['small', 'about'] as const)
      expect(shuffled([6, 7, 8, 9].flatMap(hand => [{ hand, surface }, { hand, ended: true, surface }])), surface).toEqual([]);
    expect(shuffled([{ hand: 7 }, { hand: 8 }, { hand: 8, onScreen: false }, { hand: 8, ended: true, onScreen: false }, { hand: 8, ended: true, arrival: 'shown' }])).toEqual([]);
    expect(shuffled([{ hand: 7 }, { hand: 8 }, { hand: 8, ended: true, dealAt: null }])).toEqual([]);
    expect(shuffled([{ hand: 7 }, { hand: 8 }, { hand: 8, ended: true, notice: true }])).toEqual([]);
    expect(shuffled([{ hand: 7 }, { hand: 8 }, { hand: 8, ended: true, onScreen: false }])).toEqual([]);
    expect(shuffled([{ hand: 0, arrival: 'live' }, { hand: 0, ended: true }])).toEqual([]);
  });

  it('plays for the same pause each time it is asked, so a repeat state keeps one shuffle, and gives another table at the same hand its own', () => {
    expect(walk([{ hand: 7 }, { hand: 8 }, { hand: 8, ended: true }, { hand: 8, ended: true }])).toEqual([0, 0, 8, 8]);
    const a = shuffleOf({ view: 'a', from: 2 }, at({ hand: 2, ended: true, view: 'a' }), 'table', 'live');
    const again = shuffleOf(a.memo, at({ hand: 2, ended: true, view: 'a' }), 'table', 'live');
    const b = shuffleOf({ view: 'b', from: 2 }, at({ hand: 2, ended: true, view: 'b' }), 'table', 'live');
    expect(again.at).toBe(a.at);
    expect(b.at).not.toBe(a.at);
    expect(shuffleOf({ view: 'a', from: 2 }, at({ hand: 2, view: 'a' }), 'table', 'live').at, 'no pause, no key').toBe('');
  });
});

describe('deals and chip flights on a load, a reconnect or the tab shown again', () => {
  it('replays nothing a load or a reconnect brought, even a new hand, compares a state seen while away, and animates what comes live after it', () => {
    const before = frame('a', 7, seats([100, 0], [100, 0]));
    const back = frame('a', 9, seats([95, 5], [90, 10]));
    expect(animationsFor(before, back, 'reconnect')).toEqual({ kind: 'adopt' });
    expect(animationsFor(back, frame('a', 10, seats([95, 5], [90, 10])), 'live')).toMatchObject({ kind: 'events', deal: true });
    expect(animationsFor(null, frame('a', 9, seats([100, 0])), 'load')).toEqual({ kind: 'none' });
    expect(animationsFor(frame('a', 7, seats([100, 0])), frame('a', 9, seats([100, 0])), 'load')).toEqual({ kind: 'adopt' });
    expect(animationsFor(frame('a', 9, seats([100, 0])), frame('a', 9, seats([100, 0])), 'shown')).toMatchObject({ kind: 'events', newHand: false, chipsOut: [] });
  });
});

describe("the reason a view change lands on", () => {
  it('draws the reason already on screen whole after a view change, types one that arrives later or after a load of ?t, and keeps the note while the stage stays', () => {
    let seen: ViewReason = { key: 'a', reason: null };
    seen = viewReasonOf(seen, true, 'b', true, '4:2|fold');
    expect(seen).toEqual({ key: 'b', reason: '4:2|fold' });
    expect(reasonWholeOf(seen, true, 'b', '4:2|fold')).toBe(true);
    expect(reasonWholeOf(seen, true, 'b', '4:3|call')).toBe(false);
    expect(viewReasonOf(seen, true, 'b', true, '4:3|call')).toBe(seen);
    expect(viewReasonOf(seen, false, 'c', true, '4:3|call')).toBe(seen);
    expect(reasonWholeOf(seen, false, 'b', '4:2|fold')).toBe(false);
    expect(reasonWholeOf({ key: 'b', reason: '' }, true, 'b', '')).toBe(false);
    expect(reasonWholeOf(seen, true, 'c', '4:2|fold')).toBe(false);
    const loaded = viewReasonOf({ key: null, reason: null }, true, 'b', false, '4:2|fold');
    expect(loaded).toEqual({ key: 'b', reason: null });
    expect(reasonWholeOf(loaded, true, 'b', '4:2|fold')).toBe(false);
  });
});

describe('the deck on the felt', () => {
  const RIFFLE_MS = 900, DEAL_AT = 2000;
  const shuffle = (over: Partial<Extract<DeckChange, { kind: 'shuffle' }>> = {}): DeckChange => ({ kind: 'shuffle', at: 0, view: 't', epoch: 0, hand: 7, riffleMs: RIFFLE_MS, dealAt: DEAL_AT, ...over });
  const table = (over: Partial<DeckTable> = {}): DeckTable => ({ view: 't', epoch: 0, hand: 7, ended: true, reduce: false, ...over });
  const run = (...changes: DeckChange[]) => changes.reduce(deckAfter, NO_DECK);
  const tick = (at: number): DeckChange => ({ kind: 'tick', at });
  const deal = (at: number, leaves: number, hand = 8): DeckChange => ({ kind: 'deal', at, hand, leaves });
  const settle = (d: Deck) => {
    for (let at = deckNext(d); at !== Infinity; at = deckNext(d)) d = deckAfter(d, tick(at));
    return d;
  };

  it('is there only for its own view, epoch and hand, and leaves the felt when the hole cards leave it, when there is no deal to show, when the hand ends first, or when no hand comes', () => {
    const d = run(shuffle());
    expect(deckOf(NO_DECK, table())).toBeNull();
    expect(deckOf(d, table())).not.toBeNull();
    for (const other of [{ view: 'u' }, { view: null }, { epoch: 1 }, { hand: 9, ended: false }, { hand: 6 }, { hand: 7, ended: false }]) expect(deckOf(d, table(other)), JSON.stringify(other)).toBeNull();
    const live = table({ hand: 8, ended: false });
    const dealt = run(shuffle(), tick(DEAL_AT), deal(DEAL_AT, DEAL_AT + 2380), deal(DEAL_AT + 10, DEAL_AT + 9999));
    expect(deckOf(dealt, live)).not.toBeNull();
    expect(deckNext(dealt), 'only the first deal of the hand counts').toBe(DEAL_AT + 2380);
    expect(deckOf(deckAfter(dealt, tick(deckNext(dealt))), live)).toBeNull();
    expect(deckOf(settle(dealt), live)).toBeNull();
    expect(deckOf(dealt, table({ hand: 8, ended: true })), 'the new hand ended before its deal was done').toBeNull();
    expect(deckOf(run(shuffle(), tick(DEAL_AT), deal(DEAL_AT, DEAL_AT)), live), 'no deal to show').toBeNull();
    expect(deckOf(run(shuffle()), table({ reduce: true }))).toBeNull();
    const alone = settle(d);
    expect(deckOf(alone, table())).toBeNull();
    expect(deckOf(alone, live)).toBeNull();
    expect(deckNext(alone)).toBe(Infinity);
  });
});
