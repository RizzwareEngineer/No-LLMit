import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { frameOf, moveOf, rowOf, turnOf } from '../../tests/fixture/rows';
import { GameStream } from './api';
import type { TablePayload, TurnPayload } from './contract';
import type { StatsResponse } from './stats';
import { EMPTY_TABLE, type Clock, type Tables, applyStats, applyTables, arrive, arrivedClock, arrivedDealAt, clockMs } from './stream';

type Handler = ((e: Event) => void) | null;
let opened: FakeEventSource[] = [];
class FakeEventSource {
  closed = false;
  readyState = 0;
  onopen: Handler = null;
  onerror: Handler = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  constructor(readonly url: string) { opened.push(this); }
  close() { this.closed = true; }
}
const last = () => opened.at(-1)!;
const fail = () => last().onerror!(new Event('error'));
const open = () => last().onopen!(new Event('open'));
const message = () => last().onmessage!({ data: JSON.stringify(frameOf({})) });
const wait = () => vi.advanceTimersByTime(30_000);

const seeded = (seed: number) => () => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed / 2 ** 31; };

describe("the stream client's reconnect loop", () => {
  beforeEach(() => {
    opened = [];
    vi.stubGlobal('EventSource', FakeEventSource);
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockImplementation(seeded(11));
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  const start = () => {
    const s = new GameStream(), statuses: string[] = [];
    s.onStatus = st => statuses.push(st);
    s.connect().catch(() => {});
    return { s, statuses };
  };

  it('ends at open after two errors and then an open', () => {
    const { statuses } = start();
    fail(); wait();
    fail(); wait();
    open();
    expect(statuses.at(-1)).toBe('open');
    expect(opened.length).toBe(3);
    expect(opened.slice(0, 2).every(es => es.closed), 'every failed stream is closed by the client').toBe(true);
  });

  it('says gave_up after ten failed reconnects, still tries in the background without taking that back, and Retry starts a fresh round', () => {
    const { s, statuses } = start();
    fail();
    for (let i = 0; i < 10; i++) { expect(statuses.at(-1)).toBe('reconnecting'); wait(); fail(); }
    expect(statuses.at(-1)).toBe('gave_up');
    expect(opened.length).toBe(11);
    vi.advanceTimersByTime(9_999);
    expect(opened.length, 'at most every 10 s').toBe(11);
    wait(); fail();
    expect(opened.length).toBe(12);
    expect(statuses.slice(-2), 'the page keeps saying that it cannot reach the server').toEqual(['gave_up', 'gave_up']);
    wait(); open();
    expect(statuses.at(-1), 'an engine that comes back is found without a click').toBe('open');
    fail();
    expect(statuses.at(-1)).toBe('gave_up');
    s.retry();
    expect(statuses.at(-1)).toBe('reconnecting');
    open();
    expect(statuses.at(-1)).toBe('open');
  });

  it('keeps backing off to gave_up for a stream that opens and ends before any message, and starts the count over after a message', () => {
    const { statuses } = start();
    for (let i = 0; i < 10; i++) { open(); fail(); wait(); }
    open(); fail();
    expect(statuses.at(-1)).toBe('gave_up');
    opened = [];
    const again = start();
    for (let i = 0; i < 9; i++) { open(); fail(); wait(); }
    open(); message(); fail(); wait();
    for (let i = 0; i < 9; i++) { fail(); wait(); }
    expect(again.statuses.at(-1), 'a message starts the count over').toBe('reconnecting');
  });

  it('says reconnecting and never open on an address that answers 404', () => {
    const { statuses } = start();
    for (let i = 0; i < 3; i++) { last().readyState = 2; fail(); wait(); }
    expect(new Set(statuses)).toEqual(new Set(['reconnecting']));
    expect(opened.every(es => es.url.endsWith('/live'))).toBe(true);
  });

  it('waits at most 1 s for the first reopen, and 2 s x n x 0.5 to 1.5 for later ones', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.999);
    start();
    fail();
    vi.advanceTimersByTime(998); expect(opened.length).toBe(1);
    vi.advanceTimersByTime(2); expect(opened.length).toBe(2);
    fail();
    vi.advanceTimersByTime(5995); expect(opened.length).toBe(2);
    vi.advanceTimersByTime(2); expect(opened.length).toBe(3);
  });
});

const T = 'tbl_0000000000000001';
const state = (handNumber: number, more: Record<string, unknown> = {}) => ({ handNumber, players: [], ...more });
const thinking = (turn: number, playerIdx = 2, startedAt = 0, budgetMs = 45_000) => turnOf(turn, playerIdx, 'B', { startedAt, budgetMs });
const moved = (turn: TurnPayload, at: number, applied = false): TurnPayload => ({ ...turn, move: moveOf('RAISE', 60, 'strong', { at }), applied });
const go = (t: Tables, row: TablePayload, now = 0, receivedAt = now, key = T) => applyTables(t, frameOf({ [key]: row }, now), receivedAt);

describe('the rows of the stream as the tables on screen', () => {
  it('keeps the turn on screen through a whole update and replaces everything else', () => {
    const cards = [{ playerIdx: 0, playerName: 'A', card: 'Ah' }], turn = thinking(5, 2, 1000);
    const t = go({}, rowOf(state(4), { notice: { kind: 'cap', message: 'x' }, buttonCards: cards, turn }), 1000);
    const kept = go(t, rowOf(state(4), { buttonCards: cards, turn }), 5000);
    expect(kept[T].display, 'same hand and turn: display kept').toBe(t[T].display);
    expect(kept[T].clock, 'and the clock').toBe(t[T].clock);
    expect(kept[T].gameState, 'and the state, which did not change').toBe(t[T].gameState);
    expect(kept[T].notice, 'a null notice clears the one on screen').toBeNull();
    expect(kept[T].buttonDetermination!.cards.length, 'button cards replaced, not appended').toBe(1);
    const fresh = go(t, rowOf(state(4), { turn: thinking(6, 3, 2000) }), 5000)[T];
    expect(fresh.clock!.id, 'another turn: another clock').not.toBe(t[T].clock!.id);
    expect(clockMs(fresh.clock!, 5000), 'less the time the turn had already run').toBe(42_000);
    expect(go(t, rowOf(state(4)), 5000)[T].display, 'a null turn clears the display').toBeNull();
    expect(applyTables(t, frameOf({ other: rowOf(state(1)) }, 0), 0)[T], 'a table that an update does not name stays as it is').toBe(t[T]);
    expect(Object.keys(applyTables(t, frameOf({}, 0, { all: true }), 0)), 'a whole update drops the tables it does not name').toEqual([]);
    expect(applyTables(t, { now: 0 }, 0)).toEqual(t);
  });

  it('reads the phase from the row, and keeps the very display object of the turn on screen', () => {
    const turn = thinking(5, 2, 1000);
    const phase = (more: TurnPayload) => go({}, rowOf(state(4), { turn: more }))[T].display!.phase;
    expect([phase(turn), phase(moved(turn, 3000)), phase(moved(turn, 3000, true))]).toEqual(['thinking', 'reasoning', 'revealed']);

    const think = go({}, rowOf(state(4), { turn }), 1000);
    const reasoning = go(think, rowOf(state(4), { turn: moved(turn, 3000) }), 3000);
    expect(reasoning[T].clock, 'the move stops the clock of its turn').toEqual({ ...think[T].clock, stoppedAt: 3000 });
    expect(clockMs(reasoning[T].clock!, 60_000), 'a stopped clock holds the time left when the move was made, however late it is read').toBe(43_000);
    const again = go(reasoning, rowOf(state(4), { turn: moved(turn, 3000) }), 6000)[T];
    expect(again.display, 'the same turn keeps the very same display object').toBe(reasoning[T].display);
    expect(again.clock).toBe(reasoning[T].clock);
    const revealed = go(reasoning, rowOf(state(4), { turn: moved(turn, 3000, true) }), 7000);
    expect(revealed[T].display!.phase).toBe('revealed');
    expect(revealed[T].clock).toBe(reasoning[T].clock);
    const still = go(revealed, rowOf(state(4, { pot: 9 }), { turn: moved(turn, 3000, true) }), 9000)[T];
    expect(still.display, 'revealed stays the very same object').toBe(revealed[T].display);
    expect(go(revealed, rowOf(state(4), { turn: moved(thinking(7, 2, 8000), 9000, true) }), 9000)[T].display!.turn, 'a different turn replaces it').toBe(7);
  });

  it("carries a row's peeked seats into the table view, and the next row replaces them", () => {
    let t = go({}, rowOf(state(4, { peeked: [3, 5] })));
    expect((t[T].gameState as unknown as { peeked: number[] }).peeked).toEqual([3, 5]);
    t = go(t, rowOf(state(4, { peeked: [3, 5, 6] })));
    expect((t[T].gameState as unknown as { peeked: number[] }).peeked).toEqual([3, 5, 6]);
  });

  it('never carries a turn, its clock or a notice into the next hand when turn numbers start over', () => {
    const t = go({}, rowOf(state(4), { turn: thinking(1, 2, 1000), notice: { kind: 'saving', message: 'x' }, buttonWinner: { playerIdx: 0, playerName: 'A' } }), 1000);
    const dealt = go(t, rowOf(state(5)), 2000)[T];
    expect([dealt.display, dealt.clock, dealt.notice, dealt.buttonDetermination]).toEqual([null, null, null, null]);
    const joined = go(t, rowOf(state(5), { turn: thinking(1, 3, 3000) }), 3000)[T];
    expect(joined.display!.playerIdx).toBe(3);
    expect(joined.clock!.id).not.toBe(t[T].clock!.id);
    expect(clockMs(joined.clock!, 3000)).toBe(45_000);
  });

  it('builds one table from a sequence of rows', () => {
    const cards = [{ playerIdx: 0, playerName: 'A', card: 'Ah' }, { playerIdx: 1, playerName: 'B', card: 'Kd' }];
    let t = go({}, rowOf(state(1), { notice: { kind: 'outage', message: 'down' } }), 100);
    expect(t[T]).toEqual({ ...EMPTY_TABLE, gameState: state(1), notice: { kind: 'outage', message: 'down' } });
    t = go(t, rowOf(state(1), { buttonCards: cards }), 500);
    expect(t[T].buttonDetermination).toEqual({ cards, winnerIdx: null, winnerName: null, isComplete: false });
    t = go(t, rowOf(state(1), { buttonCards: cards, buttonWinner: { playerIdx: 0, playerName: 'A' } }), 600);
    expect(t[T].buttonDetermination).toEqual({ cards, winnerIdx: 0, winnerName: 'A', isComplete: true });
    const turn = thinking(1, 2, 800, 30_000);
    t = go(t, rowOf(state(1), { turn }), 800);
    expect(t[T].display).toEqual({ phase: 'thinking', turn: 1, playerIdx: 2, playerName: 'B', reason: null, action: null, amount: 0 });
    expect(t[T].clock).toEqual({ id: expect.any(Number), budgetMs: 30_000, startedAt: 800, stoppedAt: null, ahead: 0 });
    t = go(t, rowOf(state(1), { turn: moved(turn, 2800) }), 2800);
    expect(t[T].display).toEqual({ phase: 'reasoning', turn: 1, playerIdx: 2, playerName: 'B', reason: 'strong', action: 'RAISE', amount: 60 });
    t = go(t, rowOf(state(1, { street: 'complete', nextHandAt: 9000 }), { turn: moved(turn, 2800, true) }), 4000);
    expect([t[T].display!.phase, t[T].clock!.stoppedAt, t[T].dealAt]).toEqual(['revealed', 2800, 9000]);
  });

  it("takes a row's depth and off mark, and leaves out what it does not carry", () => {
    const t = go({}, rowOf(state(4), { startingStack: 2000, off: true }))[T];
    expect([t.startingStack, t.off]).toEqual([2000, true]);
    const bare = go({ [T]: t }, rowOf(state(4)))[T];
    expect(['startingStack' in bare, 'off' in bare, bare.buttonDetermination]).toEqual([false, false, null]);
  });

  it('keeps the last hand and its turn under a notice, and drops the notice and the deal time with the next hand', () => {
    const closed = { kind: 'closed', message: 'The table is closed.', reopensAt: '2026-12-08T09:00:00Z' } as const;
    const done = state(7, { street: 'complete', winners: [{ playerIdx: 2, amount: 120 }] }), turn = moved(thinking(5), 3000, true);
    const live = go({}, rowOf(done, { turn }), 3000), noticed = go(live, rowOf(done, { turn, notice: closed }), 4000);
    expect(noticed[T].notice).toEqual(closed);
    expect([noticed[T].gameState, noticed[T].display, noticed[T].clock].map((x, i) => x === [live[T].gameState, live[T].display, live[T].clock][i])).toEqual([true, true, true]);
    const waiting = go({}, rowOf(state(7, { nextHandAt: 4000 }), { notice: { kind: 'cap', message: 'cap' } }), 1000);
    expect(waiting[T].dealAt).toBe(4000);
    const next = go(waiting, rowOf(state(8)), 4100)[T];
    expect([next.gameState!.handNumber, next.notice, next.dealAt]).toEqual([8, null, null]);
  });
});

describe('the shot clock', () => {
  const HOURS = 5 * 3_600_000;

  it("counts from the engine's times on a visitor's clock that is hours off, in both directions", () => {
    for (const off of [HOURS, -HOURS, 0]) {
      const t = go({}, rowOf(state(3, { nextHandAt: 60_000 }), { turn: thinking(3, 1, 10_000) }), 30_480, 30_480 + off)[T];
      expect(clockMs(t.clock!, 30_480 + off), 'less the time the turn had already run').toBe(45_000 - 20_480);
      expect(clockMs(t.clock!, 40_480 + off), '10 s later').toBe(45_000 - 30_480);
      expect(t.dealAt).toBe(60_000 + off);
    }
    expect(go({}, rowOf(state(3), { turn: thinking(3, 1, 0, 0) }))[T].clock, 'no budget: no clock').toBeNull();
  });

  it('knows when the clock stopped for a viewer who gets the move without ever having got the thinking', () => {
    const t = go({}, rowOf(state(3), { turn: moved(thinking(3, 1, 10_000), 22_000) }), 90_000, 90_000 + HOURS)[T];
    for (const later of [0, 50_000]) expect(clockMs(t.clock!, 90_000 + HOURS + later)).toBe(33_000);
  });

  it('neither restarts nor moves when the same turn comes again with another time and network delay, nor does the countdown to the next hand', () => {
    const turn = thinking(3, 1, 10_000), deal = { nextHandAt: 99_000 };
    let t = go({}, rowOf(state(3, deal), { turn }), 10_000, 10_040);
    const { clock, dealAt } = t[T];
    for (const [now, delay] of [[14_000, 170], [15_000, 3], [30_000, 900]]) {
      t = go(t, rowOf(state(3, { ...deal, pot: now }), { turn }), now, now + delay);
      expect(t[T].clock).toBe(clock);
      expect(t[T].dealAt).toBe(dealAt);
    }
    t = go(t, rowOf(state(3), { turn: moved(turn, 31_000) }), 31_000, 32_000);
    expect(t[T].clock!.id, 'the move stops the same clock').toBe(clock!.id);
    expect(clockMs(t[T].clock!, 40_000)).toBe(24_000);
  });

  it('gives the clock and the deal time as they arrived, ahead of the commit', () => {
    const at = (t: Tables, row: TablePayload, now: number, key = 'main') => { const next = go(t, row, now, now, key); arrive(next); return next; };
    const first = thinking(1, 0, 1000);
    let t = at({}, rowOf(state(1), { turn: first }), 1000);
    const committed = t.main.clock!;
    t = at(t, rowOf(state(1), { turn: moved(first, 15_500) }), 15_500);
    expect(arrivedClock(committed).stoppedAt, 'the move has arrived: the clock is stopped for the draw').toBe(15_500);
    expect(clockMs(arrivedClock(committed), 16_000), 'and holds the time left at the move').toBe(45_000 - (15_500 - 1000));
    expect(clockMs(committed, 16_000)).toBe(45_000 - (16_000 - 1000));
    t = at(t, rowOf(state(1), { turn: thinking(2, 1, 17_000, 30_000) }), 17_000);
    expect(arrivedClock(committed).stoppedAt, 'the next turn arriving too leaves the old turn stopped').toBe(15_500);
    expect(arrivedClock(t.main.clock!)).toBe(t.main.clock);
    const other: Clock = { id: -5, budgetMs: 1, startedAt: 5, stoppedAt: null, ahead: 0 };
    expect(arrivedClock(other), 'a clock never seen is its own').toBe(other);
    t = at(t, rowOf(state(1, { nextHandAt: 27_000 })), 20_000);
    t = at(t, rowOf(state(1, { nextHandAt: 29_000 })), 20_000, 'other');
    at(t, rowOf(state(1, { nextHandAt: 200_000 })), 20_000);
    expect(arrivedDealAt(27_000), 'an outage state that moved the deal counts to the new time at once').toBe(200_000);
    expect(arrivedDealAt(29_000), "another table's deal is its own").toBe(29_000);
    expect(arrivedDealAt(31_000), 'a deal time never seen is its own').toBe(31_000);
  });

  it("keeps two tables' clocks and deal times apart when their rows arrive in the same millisecond", () => {
    const at = (t: Tables, key: string, row: TablePayload, now: number) => { const next = go(t, row, now, now, key); arrive(next); return next; };
    const turn = thinking(1, 0, 4_400_000);
    let t = at({}, 'one', rowOf(state(1), { turn }), 4_400_000);
    t = at(t, 'two', rowOf(state(1), { turn }), 4_400_000);
    const one = t.one.clock!, two = t.two.clock!;
    t = at(t, 'one', rowOf(state(1), { turn: moved(turn, 4_402_000) }), 4_402_000);
    expect(arrivedClock(one).stoppedAt, 'the table that moved has its clock stopped').toBe(4_402_000);
    expect(arrivedClock(two), 'the other table keeps its own running clock').toBe(two);
    const done = rowOf(state(1, { nextHandAt: 4_427_000 }));
    t = at(t, 'one', done, 4_420_000);
    t = at(t, 'two', done, 4_420_000);
    at(t, 'one', rowOf(state(1, { nextHandAt: 4_600_000 })), 4_420_000);
    expect(arrivedDealAt(4_427_000), "a deal time two tables share never takes one table's later time").toBe(4_427_000);
  });

  it('tells a turn from another by its own identity, not by its times', () => {
    const seen = { id: -777, budgetMs: 20_000, startedAt: 777_000, stoppedAt: 778_000, ahead: 0 };
    arrive({ x: { ...EMPTY_TABLE, clock: seen } });
    const committed = { ...seen, stoppedAt: null };
    expect(arrivedClock(committed)).toBe(seen);
    const twin = { ...committed, id: -778 };
    expect(arrivedClock(twin), 'another turn with the very same times is its own').toBe(twin);
  });

  it('remembers the last 32 clocks, the oldest of them too, and the last 8 deal times of a table, newest first', () => {
    const clocks = Array.from({ length: 40 }, (_, i) => ({ id: -900_000 - i, budgetMs: 9_000, startedAt: 900_000 + i, stoppedAt: null, ahead: 0 }));
    for (const c of clocks) arrive({ y: { ...EMPTY_TABLE, clock: c } });
    const stopped = (c: (typeof clocks)[number]) => ({ ...c, stoppedAt: 1 });
    expect(arrivedClock(stopped(clocks[39]))).toBe(clocks[39]);
    expect(arrivedClock(stopped(clocks[8]))).toBe(clocks[8]);
    const lost = stopped(clocks[7]);
    expect(arrivedClock(lost), 'older than the last 32').toBe(lost);
    for (let i = 0; i < 12; i++) arrive({ z: { ...EMPTY_TABLE, dealAt: 5_000_000 + i } });
    expect(arrivedDealAt(5_000_004)).toBe(5_000_011);
    expect(arrivedDealAt(5_000_003), 'older than the last 8').toBe(5_000_003);
    arrive({ z: { ...EMPTY_TABLE, dealAt: null } });
    expect(arrivedDealAt(5_000_011)).toBe(5_000_011);
    const first = { id: -1_000_000, budgetMs: 1, startedAt: 1_000_000, stoppedAt: 1_000_001, ahead: 0 };
    for (let i = 0; i < 31; i++) arrive({ w: { ...EMPTY_TABLE, clock: { id: -2_000_000 - i, budgetMs: 2, startedAt: 2_000_000 + i, stoppedAt: null, ahead: 0 } } });
    arrive({ w: { ...EMPTY_TABLE, clock: first } });
    for (let i = 0; i < 31; i++) arrive({ w: { ...EMPTY_TABLE, clock: { id: -3_000_000 - i, budgetMs: 3, startedAt: 3_000_000 + i, stoppedAt: null, ahead: 0 } } });
    expect(arrivedClock({ ...first, stoppedAt: null })).toBe(first);
  });
});

describe('the all-time stats message', () => {
  const full = { generated_at: 'a', seated: [], models: [{ name: 'A', hands: 1 }, { name: 'B', hands: 1 }] } as unknown as StatsResponse;

  it('replaces the held stats with a full body, and held rows by name in model_names order with the changed form, dropping names it holds no row for', () => {
    const next = applyStats(full, { generated_at: 'b', seated: [], model_names: ['C', 'B', 'A'], changed: [{ name: 'C', hands: 1 }, { name: 'A', hands: 2 }] } as never)!;
    expect(next.models).toEqual([{ name: 'C', hands: 1 }, { name: 'B', hands: 1 }, { name: 'A', hands: 2 }]);
    expect(next.generated_at).toBe('b');
    expect('changed' in next).toBe(false);
    expect('model_names' in next).toBe(false);
    expect(applyStats(null, full), 'a full body replaces what is held').toBe(full);
    expect(applyStats(null, { generated_at: 'b', model_names: [], changed: [] } as never), 'a changed form with nothing held').toBeNull();
    expect(applyStats(full, { generated_at: 'c', model_names: ['Z', 'A'], changed: [] } as never)!.models, 'a name with no held row is dropped').toEqual([{ name: 'A', hands: 1 }]);
  });

  const curved = {
    generated_at: 'a', seated: [],
    models: [{ name: 'A', hands: 3, cumulative_bb: [[0, 0], [1, 1.234], [2, 2.5], [3, 3.1]], cumulative_aiev_bb: [[0, 0], [1, 1], [2, 2], [3, 3]] }],
    tables: [{ key: 'a', hands: 1, models: [] }, { key: 'b', hands: 2, models: [] }],
  } as unknown as StatsResponse;

  it('keeps the held curve up to the tail start and appends the tail', () => {
    const next = applyStats(curved, {
      generated_at: 'b', model_names: ['A'],
      changed: [{ name: 'A', hands: 4, cumulative_bb: [[3, 3.25], [4, 4]], cumulative_bb_from: 3, cumulative_aiev_bb: [[4, 4]], cumulative_aiev_bb_from: 4 }],
    } as never)!;
    expect(next.models[0].cumulative_bb).toEqual([[0, 0], [1, 1.234], [2, 2.5], [3, 3.25], [4, 4]]);
    expect(next.models[0].cumulative_aiev_bb).toEqual([[0, 0], [1, 1], [2, 2], [3, 3], [4, 4]]);
    expect('cumulative_bb_from' in next.models[0]).toBe(false);
  });

  it('replaces a curve sent whole when its stride changed', () => {
    const next = applyStats(curved, {
      generated_at: 'b', model_names: ['A'],
      changed: [{ name: 'A', hands: 4, cumulative_bb: [[0, 0], [2, 2.5], [4, 4]], cumulative_aiev_bb: [[0, 0], [2, 2], [4, 4]] }],
    } as never)!;
    expect(next.models[0].cumulative_bb).toEqual([[0, 0], [2, 2.5], [4, 4]]);
    expect(next.models[0].cumulative_aiev_bb).toEqual([[0, 0], [2, 2], [4, 4]]);
  });

  it('replaces only the tables sent, adds a table it did not hold, and keeps the others in key order', () => {
    const next = applyStats(curved, { generated_at: 'b', model_names: ['A'], changed: [], tables: [{ key: 'b', hands: 3, models: [] }] } as never)!;
    expect(next.tables).toEqual([{ key: 'a', hands: 1, models: [] }, { key: 'b', hands: 3, models: [] }]);
    expect(next.models[0]).toBe(curved.models[0]);
    const kept = applyStats(curved, { generated_at: 'c', model_names: ['A'], changed: [] } as never)!;
    expect(kept.tables).toEqual(curved.tables);
    const added = applyStats(curved, { generated_at: 'b', model_names: ['A'], changed: [], tables: [{ key: '0', hands: 1, models: [] }] } as never)!;
    expect(added.tables!.map(t => t.key), 'a table it did not hold is added').toEqual(['0', 'a', 'b']);
  });
});
