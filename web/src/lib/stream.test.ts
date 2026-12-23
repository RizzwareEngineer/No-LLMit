import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameStream, type ServerMessage } from './api';
import type { StatsResponse } from './stats';
import { EMPTY_TABLE, type Tables, applyMessage, applyStats, arrive, arrivedClock, arrivedDealAt, clockMs } from './stream';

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
const message = () => last().onmessage!({ data: JSON.stringify({ seq: 1, type: 'snapshot', payload: { tables: {} } }) });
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

  it('ends at gave_up after ten failed reconnects, and Retry starts a fresh round', () => {
    const { s, statuses } = start();
    fail();
    for (let i = 0; i < 10; i++) { expect(statuses.at(-1)).toBe('reconnecting'); wait(); fail(); }
    expect(statuses.at(-1)).toBe('gave_up');
    expect(opened.length).toBe(11);
    wait();
    expect(opened.length, 'nothing more after giving up').toBe(11);
    s.retry(); open();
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
type Frame = { seq?: number; table?: string; type: ServerMessage['type']; payload: unknown };
const msg = (m: Frame): ServerMessage => ({ seq: 1, ...m }) as ServerMessage;
const snap = (t: Record<string, unknown>) => msg({ seq: 9, type: 'snapshot', payload: { tables: { [T]: { state: state(4), turn: null, notice: null, buttonCards: [], buttonWinner: null, turnApplied: false, ...t } } } });
const thinkingTurn = (turn: number, playerIdx: number, budgetMs?: number, elapsedMs?: number) => ({ type: 'llm_thinking' as const, payload: { turn, playerIdx, playerName: 'B', budgetMs, elapsedMs } });
const actionTurn = (turn: number) => ({ type: 'llm_action' as const, payload: { turn, playerIdx: 2, playerName: 'B', action: 'RAISE', amount: 60, reason: 'strong' } });

describe("the stream's messages reduced to the tables on screen", () => {
  it('keeps the turn on screen through a snapshot and replaces everything else', () => {
    let t = applyMessage({}, msg({ table: T, type: 'game_state', payload: state(4) }), 0);
    t = applyMessage(t, msg({ seq: 2, table: T, type: 'table_notice', payload: { kind: 'cap', message: 'x' } }), 0);
    t = applyMessage(t, msg({ seq: 3, table: T, type: 'button_card', payload: { playerIdx: 0, playerName: 'A', card: 'Ah' } }), 0);
    const thinking = { type: 'llm_thinking' as const, payload: { turn: 5, playerIdx: 2, playerName: 'B', budgetMs: 45000, elapsedMs: 0 } };
    t = applyMessage(t, msg({ seq: 4, table: T, ...thinking }), 1000);
    const kept = applyMessage(t, snap({ turn: thinking, buttonCards: [{ playerIdx: 0, playerName: 'A', card: 'Ah' }] }), 5000);
    expect(kept[T].display, 'same hand and turn: display kept').toBe(t[T].display);
    expect(kept[T].clock, 'and the clock').toBe(t[T].clock);
    expect(kept[T].notice, 'a null notice clears the one on screen').toBeNull();
    expect(kept[T].buttonDetermination!.cards.length, 'button cards replaced, not appended').toBe(1);
    const fresh = applyMessage(t, snap({ turn: { type: 'llm_thinking', payload: { turn: 6, playerIdx: 3, playerName: 'C', budgetMs: 45000, elapsedMs: 20000 } } }), 5000);
    expect(fresh[T].clock!.received, 'another turn: set as if just arrived').toBe(5000);
    expect(fresh[T].clock!.elapsedMs, 'with the time the turn had already run').toBe(20000);
    expect(applyMessage(t, snap({}), 5000)[T].display, 'a null turn clears the display').toBeNull();
    expect(Object.keys(applyMessage(t, msg({ seq: 9, type: 'snapshot', payload: { tables: {} } }), 0)), 'tables absent are dropped').toEqual([]);
  });

  it('shows thinking, reasoning or revealed from a snapshot, and keeps the very display object of the turn on screen', () => {
    const thinking = thinkingTurn(5, 2, 45000, 0);
    const action = actionTurn(5);
    const phase = (t: Tables) => t[T].display!.phase;
    expect(phase(applyMessage({}, snap({ turn: thinking }), 0))).toBe('thinking');
    expect(phase(applyMessage({}, snap({ turn: action }), 0))).toBe('reasoning');
    expect(phase(applyMessage({}, snap({ turn: action, turnApplied: true }), 0))).toBe('revealed');

    let t = applyMessage({}, msg({ table: T, type: 'game_state', payload: state(4) }), 0);
    t = applyMessage(t, msg({ seq: 2, table: T, ...thinking }), 1000);
    const think = t[T];
    const acted = applyMessage(t, snap({ turn: action }), 4000)[T];
    expect(acted.display!.phase).toBe('reasoning');
    expect(acted.display!.turn).toBe(5);
    expect(acted.clock, 'the shot clock is kept, stopped: the move has arrived').toEqual({ ...think.clock, running: false, stoppedAt: 4000 });
    expect(clockMs(acted.clock!, 60000), 'a stopped clock holds the time left when the move arrived, however late it is read').toBe(45000 - (4000 - 1000));

    t = applyMessage(t, msg({ seq: 3, table: T, ...action }), 3000);
    const reasoning = t[T];
    expect(reasoning.clock, 'a live llm_action stops the clock').toEqual({ ...think.clock, running: false, stoppedAt: 3000 });
    const same = applyMessage(t, snap({ turn: action }), 6000)[T];
    expect(same.display, 'the same turn keeps the very same display object').toBe(reasoning.display);
    expect(same.clock).toBe(reasoning.clock);
    const applied = applyMessage(t, snap({ turn: action, turnApplied: true }), 6000)[T];
    expect(applied.display!.phase, 'applied: reasoning moves to revealed').toBe('revealed');
    expect(applied.clock!.running).toBe(false);

    t = applyMessage(t, msg({ seq: 4, table: T, type: 'game_state', payload: state(4) }), 7000);
    const revealed = t[T];
    const again = applyMessage(t, snap({ turn: action, turnApplied: true }), 9000)[T];
    expect(again.display, 'revealed stays the very same object').toBe(revealed.display);
    expect(again.clock).toBe(revealed.clock);

    const replaced = applyMessage(t, snap({ turn: actionTurn(7), turnApplied: true }), 9000)[T];
    expect(replaced.display, 'a different turn replaces it').not.toBe(revealed.display);
    expect(replaced.display!.turn).toBe(7);
  });

  it("carries a snapshot's peeked seats into the table view, and the next game_state replaces them", () => {
    let t = applyMessage({}, snap({ state: state(4, { peeked: [3, 5] }), turn: { type: 'llm_thinking', payload: { turn: 2, playerIdx: 5, playerName: 'E' } } }), 1000);
    expect((t[T].gameState as unknown as { peeked: number[] }).peeked).toEqual([3, 5]);
    t = applyMessage(t, msg({ seq: 10, table: T, type: 'game_state', payload: state(4, { peeked: [3, 5, 6] }) }), 2000);
    expect((t[T].gameState as unknown as { peeked: number[] }).peeked).toEqual([3, 5, 6]);
  });

  it("counts the shot clock from the engine's budget, from the time the turn had already run when it was received", () => {
    const thinking = (budgetMs?: number, elapsedMs?: number) => msg({ seq: 2, table: T, type: 'llm_thinking', payload: { turn: 3, playerIdx: 1, playerName: 'A', budgetMs, elapsedMs } });
    let t = applyMessage({}, thinking(45000, 0), 1000);
    expect(clockMs(t[T].clock!, 1000), 'live: the whole budget').toBe(45000);
    expect(clockMs(t[T].clock!, 11000), '10 s later').toBe(35000);
    t = applyMessage({}, snap({ turn: { type: 'llm_thinking', payload: { turn: 3, playerIdx: 1, playerName: 'A', budgetMs: 45000, elapsedMs: 20480 } } }), 7000);
    expect(clockMs(t[T].clock!, 7000)).toBe(45000 - 20480);
    expect(clockMs(t[T].clock!, 17000)).toBe(45000 - 20480 - 10000);
    expect(applyMessage({}, thinking(undefined, undefined), 1000)[T].clock).toBeNull();
    expect(applyMessage({}, snap({ turn: { type: 'llm_thinking', payload: { turn: 3, playerIdx: 1, playerName: 'A', elapsedMs: 5000 } } }), 1000)[T].clock).toBeNull();
    expect(applyMessage({}, thinking(30000), 1000)[T].clock!.elapsedMs, 'no elapsed time: none run').toBe(0);
  });

  it("clears the last hand's turn, clock and notice on hand_start, and never carries a turn into the next hand when turn numbers start over", () => {
    let t = applyMessage({}, msg({ table: T, type: 'game_state', payload: state(4) }), 0);
    t = applyMessage(t, msg({ seq: 2, table: T, type: 'table_notice', payload: { kind: 'saving', message: 'x' } }), 0);
    t = applyMessage(t, msg({ seq: 3, table: T, ...thinkingTurn(1, 2, 45000, 0) }), 1000);
    expect(applyMessage(t, msg({ seq: 4, table: T, type: 'table_notice', payload: { kind: '', message: '' } }), 0)[T].notice, 'an empty notice clears it').toBeNull();
    const next = applyMessage(t, msg({ seq: 4, table: T, type: 'hand_start', payload: {} }), 2000)[T];
    expect([next.display, next.clock, next.notice, next.buttonDetermination]).toEqual([null, null, null, null]);
    const joined = applyMessage(t, snap({ state: state(5), turn: thinkingTurn(1, 3, 45000, 0) }), 3000)[T];
    expect(joined.display).not.toBe(t[T].display);
    expect(joined.display!.playerIdx).toBe(3);
    expect(joined.clock!.received).toBe(3000);
  });

  it('builds one table from a sequence of live messages', () => {
    let t = applyMessage({}, msg({ table: T, type: 'game_state', payload: state(1, { nextHandInMs: 0 }) }), 100);
    expect(t[T]).toEqual({ ...EMPTY_TABLE, gameState: state(1, { nextHandInMs: 0 }), dealAt: null });
    t = applyMessage(t, msg({ table: T, type: 'table_notice', payload: { kind: 'outage', message: 'down' } }), 300);
    expect(t[T].notice).toEqual({ kind: 'outage', message: 'down' });
    t = applyMessage(t, msg({ table: T, type: 'button_card', payload: { playerIdx: 0, playerName: 'A', card: 'Ah' } }), 400);
    t = applyMessage(t, msg({ table: T, type: 'button_card', payload: { playerIdx: 1, playerName: 'B', card: 'Kd' } }), 500);
    expect(t[T].buttonDetermination).toEqual({ cards: [{ playerIdx: 0, playerName: 'A', card: 'Ah' }, { playerIdx: 1, playerName: 'B', card: 'Kd' }], winnerIdx: null, winnerName: null, isComplete: false });
    t = applyMessage(t, msg({ table: T, type: 'button_winner', payload: { playerIdx: 0, playerName: 'A' } }), 600);
    expect(t[T].buttonDetermination).toMatchObject({ winnerIdx: 0, winnerName: 'A', isComplete: true });
    t = applyMessage(t, msg({ table: T, type: 'hand_start', payload: {} }), 700);
    expect([t[T].notice, t[T].buttonDetermination]).toEqual([null, null]);
    t = applyMessage(t, msg({ table: T, ...thinkingTurn(1, 2, 30000, 0) }), 800);
    expect(t[T].display).toEqual({ phase: 'thinking', turn: 1, playerIdx: 2, playerName: 'B', reason: null, action: null, amount: 0 });
    expect(t[T].clock).toEqual({ id: expect.any(Number), budgetMs: 30000, elapsedMs: 0, received: 800, running: true });
    t = applyMessage(t, msg({ table: T, ...actionTurn(1) }), 2800);
    expect(t[T].display).toEqual({ phase: 'reasoning', turn: 1, playerIdx: 2, playerName: 'B', reason: 'strong', action: 'RAISE', amount: 60 });
    expect(t[T].clock).toEqual({ id: expect.any(Number), budgetMs: 30000, elapsedMs: 0, received: 800, running: false, stoppedAt: 2800 });
    t = applyMessage(t, msg({ table: T, type: 'game_state', payload: state(1, { street: 'complete', nextHandInMs: 5000 }) }), 4000);
    expect(t[T].display!.phase).toBe('revealed');
    expect(t[T].clock!.stoppedAt, 'a stopped clock stays where it stopped').toBe(2800);
    expect(t[T].dealAt, 'the deal: its arrival plus nextHandInMs').toBe(9000);
  });

  it('reveals nothing and keeps the display when a game_state comes while a seat is thinking', () => {
    let t = applyMessage({}, msg({ table: T, ...thinkingTurn(1, 2, 30000, 0) }), 0);
    const before = t[T];
    t = applyMessage(t, msg({ table: T, type: 'game_state', payload: state(1) }), 1000);
    expect(t[T].display).toBe(before.display);
    expect(t[T].clock).toEqual({ ...before.clock, running: false, stoppedAt: 1000 });
  });

  it('ignores a table message with no table and a type it does not know, shows a button_winner with no draw as none, and starts an unseen table empty', () => {
    const t = applyMessage({}, msg({ table: T, type: 'game_state', payload: state(1) }), 0);
    expect(applyMessage(t, msg({ type: 'game_state', payload: state(2) }), 0)).toBe(t);
    const unknown = applyMessage(t, msg({ table: T, type: 'stats' as ServerMessage['type'], payload: {} }), 0);
    expect(unknown[T]).toBe(t[T]);
    expect(applyMessage({}, msg({ table: T, type: 'button_winner', payload: { playerIdx: 0, playerName: 'A' } }), 0)[T].buttonDetermination, 'a button_winner with no draw shows none').toBeNull();
    const fresh = applyMessage({}, msg({ table: 'new', type: 'table_notice', payload: { kind: 'closed', message: 'closed' } }), 0);
    expect(fresh.new, 'a table not seen starts from the empty table').toEqual({ ...EMPTY_TABLE, notice: { kind: 'closed', message: 'closed' } });
  });

  it('drops the table_stats and the snapshot stats an older engine still sends, and keeps the very tables it held', () => {
    const old = { hands: 3, models: [{ name: 'A', hands: 3, net_chips: 5, bb100: 1 }] };
    const held = applyMessage({}, snap({}), 0);
    const tableStats = (table: string) => msg({ table, type: 'table_stats' as ServerMessage['type'], payload: old });
    expect(applyMessage(held, tableStats(T), 100)).toBe(held);
    expect(applyMessage(held, tableStats('unseen'), 100)).toBe(held);
    expect(applyMessage({}, snap({ stats: old }), 0)).toEqual(held);
  });

  it("takes a snapshot's depth and button draw, and leaves out what it does not carry", () => {
    const t = applyMessage({}, snap({ startingStack: 2000, buttonCards: [{ playerIdx: 1, playerName: 'B', card: '2c' }], buttonWinner: { playerIdx: 1, playerName: 'B' } }), 0)[T];
    expect(t.startingStack).toBe(2000);
    expect(t.buttonDetermination).toEqual({ cards: [{ playerIdx: 1, playerName: 'B', card: '2c' }], winnerIdx: 1, winnerName: 'B', isComplete: true });
    const bare = applyMessage({}, snap({}), 0)[T];
    expect('startingStack' in bare).toBe(false);
    expect(bare.buttonDetermination).toBeNull();
    const drawing = applyMessage({}, snap({ buttonCards: [{ playerIdx: 1, playerName: 'B', card: '2c' }] }), 0)[T];
    expect(drawing.buttonDetermination).toEqual({ cards: [{ playerIdx: 1, playerName: 'B', card: '2c' }], winnerIdx: null, winnerName: null, isComplete: false });
    const won = applyMessage({}, snap({ buttonWinner: { playerIdx: 3, playerName: 'D' } }), 0)[T];
    expect(won.buttonDetermination).toEqual({ cards: [], winnerIdx: 3, winnerName: 'D', isComplete: true });
  });

  it('keeps the last hand and its turn under a notice, and applies the events after a snapshot on top of it', () => {
    const closed = { kind: 'closed', message: 'The table is closed.', reopensAt: '2026-12-08T09:00:00Z' };
    const done = state(7, { street: 'complete', communityCards: ['Ah', '6c', '9d', 'Jc', 'Tc'], winners: [{ playerIdx: 2, amount: 120, handDesc: 'Pair of jacks', handType: 'Pair' }] });
    const opened = applyMessage({}, snap({ state: done, notice: closed, turn: actionTurn(5), turnApplied: true }), 1000)[T];
    expect([opened.notice, opened.gameState, opened.display!.phase, opened.display!.playerName, opened.display!.action]).toEqual([closed, done, 'revealed', 'B', 'RAISE']);
    let live = applyMessage({}, msg({ table: T, type: 'game_state', payload: done }), 0);
    live = applyMessage(live, msg({ table: T, ...thinkingTurn(5, 2, 45000, 0) }), 1000);
    live = applyMessage(live, msg({ table: T, ...actionTurn(5) }), 3000);
    const before = live[T];
    live = applyMessage(live, msg({ table: T, type: 'table_notice', payload: closed }), 4000);
    expect([live[T].gameState, live[T].display, live[T].clock], 'a notice keeps the hand, the turn and the stopped clock on screen').toEqual([before.gameState, before.display, { ...before.clock, running: false, stoppedAt: 3000 }]);

    let t = applyMessage({}, snap({ state: state(7, { nextHandInMs: 3000 }), notice: { kind: 'cap', message: 'cap' } }), 1000);
    expect(t[T].dealAt).toBe(4000);
    t = applyMessage(t, msg({ table: T, type: 'hand_start', payload: {} }), 2000);
    t = applyMessage(t, msg({ table: T, type: 'game_state', payload: state(8) }), 2100);
    expect(t[T].gameState!.handNumber).toBe(8);
    expect(t[T].notice).toBeNull();
    expect(t[T].dealAt).toBeNull();
  });
});

describe('a snapshot onto what the page already holds', () => {
  it('takes a turn onto a table that had only a notice, and onto a hand on screen with no turn yet', () => {
    const noticed = applyMessage({}, msg({ table: T, type: 'table_notice', payload: { kind: 'cap', message: 'x' } }), 0);
    expect(applyMessage(noticed, snap({ turn: thinkingTurn(1, 2, 30000, 0) }), 100)[T].display!.phase).toBe('thinking');
    const shown = applyMessage({}, msg({ table: T, type: 'game_state', payload: state(4) }), 0);
    expect(applyMessage(shown, snap({ turn: actionTurn(2) }), 100)[T].display!.phase).toBe('reasoning');
  });
});

describe('the shot clock', () => {
  it('holds a stopped clock at the moment it stopped', () => {
    expect(clockMs({ id: 0, budgetMs: 10_000, elapsedMs: 1000, received: 0, running: false, stoppedAt: 4000 }, 99_000)).toBe(5000);
    expect(clockMs({ id: 0, budgetMs: 10_000, elapsedMs: 1000, received: 0, running: true }, 4000)).toBe(5000);
    expect(clockMs({ id: 0, budgetMs: 10_000, elapsedMs: 0, received: 1000, running: false }, 3000), 'stopped with no time: read now').toBe(8000);
  });

  it('gives the clock and the deal time as they arrived, ahead of the commit', () => {
    const M = 'main';
    const go = (t: Tables, m: Omit<Frame, 'seq'>, at: number) => { t = applyMessage(t, msg({ table: M, ...m }), at); arrive(t); return t; };
    let t = go({}, { type: 'game_state', payload: { players: [], street: 'flop', pot: 0, nextHandInMs: 0 } }, 0);
    t = go(t, { type: 'llm_thinking', payload: { turn: 1, playerIdx: 0, playerName: 'A', budgetMs: 45000, elapsedMs: 0 } }, 1000);
    const committed = t[M].clock!;
    t = go(t, { type: 'llm_action', payload: { turn: 1, playerIdx: 0, playerName: 'A', action: 'CALL', amount: 1, reason: 'r' } }, 15500);
    expect(arrivedClock(committed).running, 'the move has arrived: the clock is stopped for the draw').toBe(false);
    expect(clockMs(arrivedClock(committed), 16000), 'and holds the time left at the move').toBe(45000 - (15500 - 1000));
    expect(clockMs(committed, 16000)).toBe(45000 - (16000 - 1000));
    t = go(t, { type: 'llm_thinking', payload: { turn: 2, playerIdx: 1, playerName: 'B', budgetMs: 30000, elapsedMs: 0 } }, 17000);
    expect(arrivedClock(committed).running, 'the next turn arriving too leaves the old turn stopped').toBe(false);
    expect(arrivedClock(t[M].clock!)).toBe(t[M].clock);
    const other = { id: -5, budgetMs: 1, elapsedMs: 0, received: 5, running: true };
    expect(arrivedClock(other), 'a clock never seen is its own').toBe(other);
    t = go(t, { type: 'game_state', payload: { players: [], street: 'complete', pot: 0, nextHandInMs: 7000 } }, 20000);
    t = go(t, { table: 'other', type: 'game_state', payload: { players: [], street: 'complete', pot: 0, nextHandInMs: 9000 } }, 20000);
    go(t, { type: 'game_state', payload: { players: [], street: 'complete', pot: 0, nextHandInMs: 180000 } }, 20000);
    expect(arrivedDealAt(27000), 'an outage state that moved the deal counts to the new time at once').toBe(200000);
    expect(arrivedDealAt(29000), "another table's deal is its own").toBe(29000);
    expect(arrivedDealAt(31000), 'a deal time never seen is its own').toBe(31000);
  });

  it("keeps two tables' clocks and deal times apart when their frames arrive in the same millisecond", () => {
    const go = (t: Tables, table: string, m: Omit<Frame, 'seq' | 'table'>, at: number) => { t = applyMessage(t, msg({ table, ...m }), at); arrive(t); return t; };
    const thinking = { type: 'llm_thinking' as const, payload: { turn: 1, playerIdx: 0, playerName: 'A', budgetMs: 45000, elapsedMs: 0 } };
    let t = go({}, 'one', thinking, 4_400_000);
    t = go(t, 'two', thinking, 4_400_000);
    const one = t.one.clock!, two = t.two.clock!;
    t = go(t, 'one', { type: 'llm_action', payload: { turn: 1, playerIdx: 0, playerName: 'A', action: 'CALL', amount: 1, reason: 'r' } }, 4_402_000);
    expect(arrivedClock(one).running, 'the table that moved has its clock stopped').toBe(false);
    expect(arrivedClock(two), 'the other table keeps its own running clock').toBe(two);
    expect(clockMs(arrivedClock(two), 4_410_000)).toBe(45000 - (4_410_000 - 4_400_000));
    const done = { type: 'game_state' as const, payload: { players: [], street: 'complete', pot: 0, nextHandInMs: 7000 } };
    t = go(t, 'one', done, 4_420_000);
    t = go(t, 'two', done, 4_420_000);
    go(t, 'one', { type: 'game_state', payload: { players: [], street: 'complete', pot: 0, nextHandInMs: 180000 } }, 4_420_000);
    expect(arrivedDealAt(4_427_000), "a deal time two tables share never takes one table's later time").toBe(4_427_000);
  });

  it('tells a turn from another by its own identity, not by its times', () => {
    const seen = { id: -777, budgetMs: 20_000, elapsedMs: 500, received: 777_000, running: false, stoppedAt: 778_000 };
    arrive({ x: { ...EMPTY_TABLE, clock: seen } });
    const committed = { ...seen, running: true, stoppedAt: undefined };
    expect(arrivedClock(committed)).toBe(seen);
    const twin = { ...committed, id: -778 };
    expect(arrivedClock(twin), 'another turn with the very same times is its own').toBe(twin);
  });

  it('remembers the last 32 clocks, the oldest of them too, and the last 8 deal times of a table, newest first', () => {
    const clocks = Array.from({ length: 40 }, (_, i) => ({ id: -900_000 - i, budgetMs: 9_000, elapsedMs: 0, received: 900_000 + i, running: true }));
    for (const c of clocks) arrive({ y: { ...EMPTY_TABLE, clock: c } });
    const stopped = (c: (typeof clocks)[number]) => ({ ...c, running: false });
    expect(arrivedClock(stopped(clocks[39]))).toBe(clocks[39]);
    expect(arrivedClock(stopped(clocks[8]))).toBe(clocks[8]);
    const lost = stopped(clocks[7]);
    expect(arrivedClock(lost), 'older than the last 32').toBe(lost);
    for (let i = 0; i < 12; i++) arrive({ z: { ...EMPTY_TABLE, dealAt: 5_000_000 + i } });
    expect(arrivedDealAt(5_000_004)).toBe(5_000_011);
    expect(arrivedDealAt(5_000_003), 'older than the last 8').toBe(5_000_003);
    arrive({ z: { ...EMPTY_TABLE, dealAt: null } });
    expect(arrivedDealAt(5_000_011)).toBe(5_000_011);
    const first = { id: -1_000_000, budgetMs: 1, elapsedMs: 0, received: 1_000_000, running: false };
    for (let i = 0; i < 31; i++) arrive({ w: { ...EMPTY_TABLE, clock: { id: -2_000_000 - i, budgetMs: 2, elapsedMs: 0, received: 2_000_000 + i, running: true } } });
    arrive({ w: { ...EMPTY_TABLE, clock: first } });
    for (let i = 0; i < 31; i++) arrive({ w: { ...EMPTY_TABLE, clock: { id: -3_000_000 - i, budgetMs: 3, elapsedMs: 0, received: 3_000_000 + i, running: true } } });
    expect(arrivedClock({ ...first, running: true })).toBe(first);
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
