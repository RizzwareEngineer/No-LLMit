import { describe, expect, it } from 'vitest';
import {
  type Deck, type DeckChange, type DeckTable, type Flight, type Moment, type Pause, type Shown, type Surface, type WatchedFrom, CARD_FLIGHT, CHIP_FLIGHT, DEAL_STAGGER, NO_DECK,
  broughtIn, cardsLandAt, dealOrder, deckAfter, deckNext, deckOf, isDealt, movesBetween, shownAfter, shuffleOf, shuffleWait, winnersKey,
} from './tableMotion';

type Player = Moment['players'][number];
const seat = (stack: number, currentBet = 0, more: Partial<Player> = {}): Player => ({ id: '', stack, currentBet, status: 'active', isButton: false, ...more });
const at = (players: Player[], more: Partial<Moment> = {}): Moment => ({ view: 'a', epoch: 1, hand: 7, winners: [], ...more, players: players.map((p, i) => ({ ...p, id: p.id || `p${i}` })) });
const words = ({ kind, from, to, delay }: Flight) => {
  const place = (p: Flight['from']) => ('seat' in p ? `${p.on} ${p.seat}` : p.on) + ('round' in p ? `/${p.round}` : '');
  return `${kind}: ${place(from)} > ${place(to)}${delay ? ` @${delay.toFixed(2)}` : ''}`;
};
const flown = (was: Moment | null, now: Moment) => movesBetween(was, now).flights.map(words);
const heard = (was: Moment | null, now: Moment) => movesBetween(was, now).sounds.map(s => (s.at ? `${s.kind} @${s.at.toFixed(2)}` : s.kind));
const STILL = { flights: [], sounds: [] };

describe('what flies over the table', () => {
  it('is nothing for the first state a table shows, which can be the middle of a hand, nor while the table has no seats', () => {
    expect(movesBetween(null, at([seat(80, 20), seat(0, 100, { status: 'all-in' })], { winners: [0] }))).toEqual({ clear: false, ...STILL });
    expect(movesBetween(at([seat(100)]), at([], { hand: 8 }))).toEqual({ clear: false, ...STILL });
  });

  it('is nothing when another table comes or the connection is back, also with a new hand, a bet or a win, and what still flew is cleared', () => {
    const before = at([seat(100), seat(90, 10)]), later = [seat(50, 2), seat(30)];
    for (const change of [{ view: 'b' }, { view: null }, { view: undefined }, { epoch: 2 }, { epoch: 2, hand: 9 }, { view: 'b', hand: 40, winners: [0] }]) {
      expect(movesBetween(before, at(later, change)), JSON.stringify(change)).toEqual({ clear: true, ...STILL });
    }
    const back = at([seat(95, 5), seat(90, 10)], { epoch: 2, hand: 9 });
    expect(flown(back, at([seat(95, 5), seat(70, 30)], { epoch: 2, hand: 9 })), 'the next bet').toEqual(['chip: seat 1 > bet 1']);
  });

  it('on a new hand is every hole card from the deck, one by one from the seat after the button, and the blinds', () => {
    const cards = ['As', 'Kd'];
    const now = at([seat(100, 0, { holeCards: cards, isButton: true }), seat(95, 5, { holeCards: cards }), seat(90, 10, { holeCards: cards })], { hand: 8 });
    const was = at([seat(100), seat(100), seat(100)]);
    expect(flown(was, now)).toEqual([
      'card: deck > holeCard 0/0 @0.28', 'card: deck > holeCard 0/1 @0.70',
      'card: deck > holeCard 1/0', 'card: deck > holeCard 1/1 @0.42',
      'card: deck > holeCard 2/0 @0.14', 'card: deck > holeCard 2/1 @0.56',
      'chip: seat 1 > bet 1', 'chip: seat 2 > bet 2',
    ]);
    expect(heard(was, now)).toEqual(['deal @0.56', 'deal @0.98', 'deal @0.28', 'deal @0.70', 'deal @0.42', 'deal @0.84', 'chip']);
    expect(movesBetween(was, now).clear).toBe(true);
    expect(flown({ ...was, hand: 0 }, now), "the session's first hand deals no cards").toEqual(['chip: seat 1 > bet 1', 'chip: seat 2 > bet 2']);
  });

  it('is a chip from a seat that bets, and none for a stack that grows or a player who just sat down', () => {
    const was = at([seat(100), seat(100)]), now = at([seat(100), seat(80, 20)]);
    expect(movesBetween(was, now).clear).toBe(false);
    expect(flown(was, now)).toEqual(['chip: seat 1 > bet 1']);
    expect(heard(was, now)).toEqual(['chip']);
    expect(flown(at([seat(100)]), at([seat(120), seat(50, 0, { id: 'new' })]))).toEqual([]);
  });

  it('is a whole stack for an all-in, also for a call that is not in full, and a chip for a call that leaves something behind', () => {
    const allIn = { status: 'all-in' };
    const was = at([seat(300), seat(200), seat(500)]), shove = at([seat(0, 300, allIn), seat(200), seat(500)]);
    expect(flown(was, shove)).toEqual(['stack: seat 0 > bet 0']);
    expect(heard(was, shove)).toEqual(['push']);
    const short = at([seat(0, 300, allIn), seat(0, 200, allIn), seat(500)]);
    expect(flown(shove, short)).toEqual(['stack: seat 1 > bet 1']);
    expect(flown(short, at([seat(0, 300, allIn), seat(0, 200, allIn), seat(200, 300)]))).toEqual(['chip: seat 2 > bet 2']);
    expect(flown(short, short)).toEqual([]);
  });

  it('is every bet into the pot when a street ends, with a last call straight into it, and nothing while a bet is still out', () => {
    const was = at([seat(80, 20), seat(90, 10), seat(100)]);
    expect(flown(was, at([seat(80), seat(90), seat(100)]))).toEqual(['chip: sweptBet 0 > pot', 'chip: sweptBet 1 > pot']);
    expect(flown(was, at([seat(80), seat(80), seat(100)]))).toEqual(['chip: sweptBet 0 > pot', 'chip: seat 1 > pot', 'chip: sweptBet 1 > pot']);
    expect(flown(was, at([seat(80), seat(80, 20), seat(100)]))).toEqual(['chip: seat 1 > bet 1']);
    expect(flown(at([seat(100)]), at([seat(100)]))).toEqual([]);
    expect(flown(was, at([seat(100), seat(100), seat(100)], { hand: 8 })), 'a new hand').toEqual([]);
  });

  it('is a chip from the pot to the winner, once, and with a side pot to each of the two, one after the other', () => {
    const was = at([seat(100), seat(100), seat(100)]);
    const one = { ...was, winners: [2] }, two = { ...was, winners: [0, 2] };
    expect(flown(was, one)).toEqual(['chip: pot > seat 2']);
    expect(heard(was, one)).toEqual(['showdown']);
    expect(flown(was, two)).toEqual(['chip: pot > seat 0', 'chip: pot > seat 2 @0.06']);
    expect(movesBetween(two, { ...two, winners: [0, 2] })).toEqual({ clear: false, ...STILL });
    expect(movesBetween(two, was)).toEqual({ clear: false, ...STILL });
  });

  it('pays the winners after the last bets have reached the pot', () => {
    const was = at([seat(80, 20), seat(80, 20)]), won = at([seat(80), seat(80)], { winners: [0, 1] });
    expect(flown(was, won)).toEqual(['chip: sweptBet 0 > pot', 'chip: sweptBet 1 > pot', 'chip: pot > seat 0 @0.40', 'chip: pot > seat 1 @0.46']);
    expect(heard(was, won)).toEqual(['chip', 'showdown']);
    expect(CHIP_FLIGHT).toBe(0.4);
  });

  it('names a win by its hand and its winners', () => {
    expect([winnersKey({ hand: 7, winners: [] }), winnersKey({ hand: 7, winners: [0, 2] }), winnersKey({ hand: 8, winners: [0, 2] })]).toEqual(['', '7:0,2', '8:0,2']);
  });
});

describe('the hole cards a seat shows', () => {
  it('are dealt first to the seat after the button, round the table, and last to the button, and each lands after its flight', () => {
    const table = Array.from({ length: 9 }, (_, i) => seat(100, 0, { isButton: i === 3 }));
    expect(table.map((_, i) => dealOrder(table, i))).toEqual([5, 6, 7, 8, 0, 1, 2, 3, 4]);
    expect(cardsLandAt(table)[4]).toEqual([CARD_FLIGHT, 9 * DEAL_STAGGER + CARD_FLIGHT]);
  });

  it('walks a view change, a reconnect and the next hands: the first hand and a hand brought in show as they stand, the next is dealt', () => {
    let shown: Shown = { layout: 'desk', view: 'a', epoch: 1, hand: 0, firstHand: 0 };
    const step = (view: string, hand: number, epoch = 1, seats = 9) => {
      shown = shownAfter(shown, { layout: 'desk', view, epoch, hand }, seats);
      return isDealt(shown, hand);
    };
    expect([step('a', 0, 1, 0), step('a', 10), step('a', 11), step('b', 40), step('b', 41), step('a', 12)]).toEqual([false, false, true, false, true, false]);
    expect(broughtIn(shown, 12)).toBe(true);
    expect([step('a', 15, 2), step('a', 16, 2)], 'a reconnect brings its hand like a view change').toEqual([false, true]);
    expect(broughtIn(shown, 16)).toBe(false);
    expect(shownAfter(shown, { ...shown, hand: 17 }, 9), 'nothing changed').toBe(shown);
  });
});

describe('the shuffle between hands', () => {
  type Step = { hand: number; ended?: boolean; view?: string | null; epoch?: number; surface?: Surface; onScreen?: boolean; notice?: boolean; dealAt?: number | null; load?: boolean };
  const pause = ({ ended = false, dealAt = ended ? 50_000 : null, notice = false, surface = 'table' }: Step): Pause => ({ ended, dealAt, notice, surface });
  const walk = (steps: Step[]) => {
    let watched: WatchedFrom | null = null;
    return steps.map(s => {
      const next = shuffleOf(s.load ? null : watched, { view: s.view === undefined ? 't' : s.view, epoch: s.epoch ?? 0, hand: s.hand }, pause(s), s.onScreen ?? true);
      watched = next.watched;
      return Number(next.at.split('#')[1] ?? 0);
    });
  };
  const shuffled = (steps: Step[]) => walk(steps).filter(Boolean);

  it('plays between two hands on a full-size table watched whole since before the previous hand ended', () => {
    expect(walk([{ hand: 7 }, { hand: 7, ended: true }, { hand: 8 }, { hand: 8, ended: true }, { hand: 9 }])).toEqual([0, 0, 0, 8, 0]);
    expect(shuffled([{ hand: 7, ended: true }, { hand: 8 }, { hand: 8, ended: true }]), 'the first hand watched whole after a load').toEqual([8]);
    expect(walk([{ hand: 3, view: null }, { hand: 7, view: 'b' }, { hand: 7, ended: true, view: 'b' }, { hand: 8, view: 'b' }, { hand: 8, ended: true, view: 'b' }]), 'after a table is opened').toEqual([0, 0, 0, 0, 8]);
    expect(walk([{ hand: 3, view: 'a' }, { hand: 3, ended: true, view: 'a' }, { hand: 9, ended: true, view: 'b' }, { hand: 10, view: 'b' }, { hand: 10, ended: true, view: 'b' }]), 'arrived during a pause').toEqual([0, 0, 0, 0, 10]);
    expect(walk([{ hand: 7 }, { hand: 8, epoch: 1, ended: true }, { hand: 9, epoch: 1 }, { hand: 9, epoch: 1, ended: true }]), 'after a reconnect').toEqual([0, 0, 0, 9]);
    expect(walk([{ hand: 7 }, { hand: 8, onScreen: false }, { hand: 8 }, { hand: 9 }, { hand: 9, ended: true }]), 'after the tab is shown again').toEqual([0, 0, 0, 0, 9]);
  });

  it('plays none at the end of a hand the page loaded, reloaded, reconnected, was shown again or switched table into', () => {
    expect(shuffled([{ hand: 7 }, { hand: 7, ended: true }])).toEqual([]);
    expect(shuffled([{ hand: 7, ended: true }, { hand: 7, ended: true }])).toEqual([]);
    const reload = (s: Step[]) => shuffled([{ hand: 6 }, { hand: 6, ended: true }, { hand: 7 }, ...s]);
    expect(reload([{ hand: 7, load: true }, { hand: 7, ended: true }])).toEqual([]);
    expect(reload([{ hand: 7, ended: true, load: true }])).toEqual([]);
    expect(shuffled([{ hand: 7 }, { hand: 8 }, { hand: 8, epoch: 1 }, { hand: 8, epoch: 1, ended: true }])).toEqual([]);
    expect(shuffled([{ hand: 7 }, { hand: 8 }, { hand: 8, onScreen: false }, { hand: 8, ended: true }])).toEqual([]);
    expect(shuffled([{ hand: 7 }, { hand: 8 }, { hand: 8, ended: true, onScreen: false }, { hand: 8, ended: true }])).toEqual([]);
    expect(shuffled([{ hand: 3, view: 'a' }, { hand: 4, view: 'a' }, { hand: 5, view: 'b' }, { hand: 5, ended: true, view: 'a' }]), 'back on the first table').toEqual([]);
  });

  it("plays none on the overview's small tables or the About table, off screen, under a notice, without a deal time, or before the first hand", () => {
    for (const surface of ['small', 'about'] as const)
      expect(shuffled([6, 7, 8, 9].flatMap(hand => [{ hand, surface }, { hand, ended: true, surface }])), surface).toEqual([]);
    expect(shuffled([{ hand: 7 }, { hand: 8 }, { hand: 8, ended: true, dealAt: null }])).toEqual([]);
    expect(shuffled([{ hand: 7 }, { hand: 8 }, { hand: 8, ended: true, notice: true }])).toEqual([]);
    expect(shuffled([{ hand: 7 }, { hand: 8 }, { hand: 8, ended: true, onScreen: false }])).toEqual([]);
    expect(shuffled([{ hand: 0 }, { hand: 0, ended: true }])).toEqual([]);
  });

  it('plays for the same pause each time it is asked, so a repeat state keeps one shuffle, and gives another table at the same hand its own', () => {
    expect(walk([{ hand: 7 }, { hand: 8 }, { hand: 8, ended: true }, { hand: 8, ended: true }])).toEqual([0, 0, 8, 8]);
    const end = (view: string) => shuffleOf({ view, epoch: 0, hand: 2 }, { view, epoch: 0, hand: 2 }, pause({ hand: 2, ended: true }), true).at;
    expect(end('a')).toBe(end('a'));
    expect(end('b')).not.toBe(end('a'));
  });

  it('starts so that the riffle is over a moment before the deal, and never without a deal time', () => {
    expect(shuffleWait(10_000, 5_000, 0.9)).toBe(3_000);
    expect(shuffleWait(null, 5_000, 0.9)).toBe(-1);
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
