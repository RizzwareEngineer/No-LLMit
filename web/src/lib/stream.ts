// What the stream's messages do to the page's state. Pure, so the stream test runs it under plain Node.
import type { ButtonCardPayload, ButtonWinnerPayload, GameState, LLMActionPayload, LLMThinkingPayload, ServerMessage, TableNoticePayload } from './api';
import type { ModelStats, StatsResponse } from './stats';

// Display phases for each LLM turn
type DisplayPhase = 'thinking' | 'reasoning' | 'revealed';

// What's currently being displayed to the user
export interface DisplayState {
  phase: DisplayPhase;
  turn: number; // the engine's turn number within the hand
  playerIdx: number;
  playerName: string;
  reason: string | null;
  action: string | null;
  amount: number;
  prompt?: string;
  reply?: string;
}

// Button determination state

export interface ButtonDetermination {
  cards: ButtonCardPayload[];
  winnerIdx: number | null;
  winnerName: string | null;
  isComplete: boolean;
}

// One table as the page knows it.
export interface TableView {
  gameState: GameState | null;
  notice: TableNoticePayload | null; // table closed, capped, in an outage or saving
  display: DisplayState | null;
  clock: Clock | null; // the shot clock: llm_thinking starts it, the turn's llm_action stops it; null when the engine sent no budget
  buttonDetermination: ButtonDetermination | null;
  dealAt: number | null; // Date.now() at which the engine deals the next hand: the arrival of its nextHandInMs plus it
  startingStack?: number; // in chips, also the rebuy: the table's depth (the snapshot's)
  pnl?: TablePnL; // the table's all-time profit and loss (table_stats); absent until the engine has one
}

// A table's table_stats payload: its hands and each model's profit and loss there, net chips most first.
interface TablePnL {
  hands: number;
  models: { name: string; hands: number; net_chips: number; bb100: number }[];
}

// The turn's time as the engine sent it: budgetMs for the turn, elapsedMs already run when it was sent
// (a snapshot's), and when this page received it.
export interface Clock {
  budgetMs: number;
  elapsedMs: number;
  received: number;
  running: boolean;
  stoppedAt?: number; // when this page received the move (llm_action) or the state that stopped it: the clock holds there
}

// Milliseconds left on the shot clock at `now`; a stopped clock's at the moment it stopped, which it then holds.
export const clockMs = (c: Clock, now: number) => c.budgetMs - c.elapsedMs - ((c.running ? now : c.stoppedAt ?? now) - c.received);

// Whole seconds left on the shot clock at `now`, never below 0.
export const clockLeft = (c: Clock, now: number) => Math.max(0, Math.ceil(clockMs(c, now) / 1000));

// The share of the turn's budget left, 0 to 1, for `left` seconds from clockLeft (rounded up, so capped at 1).
export const clockShare = (left: number, budgetMs: number) => Math.min(1, (left * 1000) / budgetMs);

export type Tables = Record<string, TableView>;

export const EMPTY_TABLE: TableView = { gameState: null, notice: null, display: null, clock: null, buttonDetermination: null, dealAt: null };

export function tableFor<T extends TableView>(tables: readonly (T & { key: string })[], focus: string | null, fallback: string): (T & { key: string }) | null {
  if (focus !== null) return tables.find(t => t.key === focus) ?? null;
  return tables.find(t => t.key === fallback) ?? tables[0] ?? null;
}

type Turn = { type: 'llm_thinking' | 'llm_action'; payload: unknown };

interface SnapshotTable {
  startingStack?: number;
  stats?: TablePnL;
  state: GameState;
  turn: Turn | null;
  turnApplied: boolean; // turn is an llm_action the state already shows
  notice: TableNoticePayload | null;
  buttonCards: ButtonCardPayload[];
  buttonWinner: ButtonWinnerPayload | null;
}

// The server owns the clock: it sends llm_thinking, then llm_action, then the
// game_state with the action applied, each at the moment it should appear.
function applyTurn(v: TableView, turn: Turn, now: number): TableView {
  if (turn.type === 'llm_thinking') {
    const p = turn.payload as LLMThinkingPayload;
    return {
      ...v,
      display: { phase: 'thinking', turn: p.turn, playerIdx: p.playerIdx, playerName: p.playerName, reason: null, action: null, amount: 0, ...(p.prompt ? { prompt: p.prompt } : {}) },
      clock: p.budgetMs ? { budgetMs: p.budgetMs, elapsedMs: p.elapsedMs ?? 0, received: now, running: true } : null,
    };
  }
  const p = turn.payload as LLMActionPayload;
  const prompt = p.prompt || (v.display?.turn === p.turn ? v.display.prompt : undefined);
  return {
    ...v,
    clock: stopped(v.clock, now), // the move has arrived: the clock holds
    display: {
      phase: 'reasoning',
      turn: p.turn,
      playerIdx: p.playerIdx,
      playerName: p.playerName,
      reason: p.reason,
      action: p.action,
      amount: p.amount,
      ...(prompt ? { prompt } : {}),
      ...(p.reply ? { reply: p.reply } : {}),
    },
  };
}

const dealAt = (g: GameState, now: number) => (g.nextHandInMs ? now + g.nextHandInMs : null);

const stopped = (c: Clock | null, now: number) => (c?.running ? { ...c, running: false, stoppedAt: now } : c);

// The action has been applied to the table: its reasoning is revealed and the shot clock stops, if it still runs.
function reveal(v: TableView, now: number): TableView {
  return {
    ...v,
    display: v.display?.phase === 'reasoning' ? { ...v.display, phase: 'revealed' } : v.display,
    clock: stopped(v.clock, now),
  };
}

function applyTableMessage(v: TableView, m: ServerMessage, now: number): TableView {
  switch (m.type) {
    case 'game_state':
      return reveal({ ...v, gameState: m.payload as GameState, dealAt: dealAt(m.payload as GameState, now) }, now);
    case 'table_stats':
      return { ...v, pnl: m.payload as TablePnL };
    case 'table_notice': {
      const notice = m.payload as TableNoticePayload;
      return { ...v, notice: notice.kind ? notice : null };
    }
    case 'hand_start':
      return { ...v, notice: null, buttonDetermination: null, display: null, clock: null };
    case 'llm_thinking':
    case 'llm_action':
      return applyTurn(v, m as Turn, now);
    case 'button_card':
      return {
        ...v,
        buttonDetermination: {
          cards: [...(v.buttonDetermination?.cards || []), m.payload as ButtonCardPayload],
          winnerIdx: null,
          winnerName: null,
          isComplete: false,
        },
      };
    case 'button_winner': {
      const bw = m.payload as ButtonWinnerPayload;
      const bd = v.buttonDetermination;
      return { ...v, buttonDetermination: bd ? { ...bd, winnerIdx: bw.playerIdx, winnerName: bw.playerName, isComplete: true } : null };
    }
  }
  return v;
}

// A snapshot replaces the table, except that the turn already on screen keeps its display object and shot clock,
// so a reconnect neither retypes the reasoning nor resets the clock; an action on screen as reasoning is revealed once
// the snapshot says it was applied. A thinking seat whose action came while the stream was down keeps its clock, as on
// a live llm_action.
function fromSnapshot(prev: TableView | undefined, s: SnapshotTable, now: number): TableView {
  const sameHand = prev?.gameState?.handNumber === s.state.handNumber;
  const base: TableView = {
    gameState: s.state,
    dealAt: dealAt(s.state, now),
    ...(s.startingStack ? { startingStack: s.startingStack } : {}),
    ...(s.stats ? { pnl: s.stats } : {}),
    notice: s.notice,
    display: null,
    clock: null,
    buttonDetermination: s.buttonCards.length || s.buttonWinner
      ? {
        cards: s.buttonCards,
        winnerIdx: s.buttonWinner?.playerIdx ?? null,
        winnerName: s.buttonWinner?.playerName ?? null,
        isComplete: !!s.buttonWinner,
      }
      : null,
  };
  if (!s.turn) return base;
  const p = s.turn.payload as LLMActionPayload, d = sameHand && prev!.display?.turn === p.turn ? prev!.display : null;
  const kept = { ...base, display: d, clock: d && prev!.clock }; // this turn as it is on screen
  const onScreen = s.turn.type === 'llm_thinking' ? d?.phase === 'thinking' : d?.phase === 'reasoning' || d?.phase === 'revealed';
  const v = onScreen ? kept : applyTurn(d?.phase === 'thinking' ? kept : base, s.turn, now);
  return s.turnApplied ? reveal(v, now) : v;
}

// Applies one table message, or a snapshot, which replaces every table (tables absent from it are dropped).
export function applyMessage(tables: Tables, m: ServerMessage, now: number): Tables {
  if (m.type === 'snapshot') {
    const snap = (m.payload as { tables: Record<string, SnapshotTable> }).tables;
    return Object.fromEntries(Object.entries(snap).map(([id, s]) => [id, fromSnapshot(tables[id], s, now)]));
  }
  if (!m.table) return tables;
  return { ...tables, [m.table]: applyTableMessage(tables[m.table] ?? EMPTY_TABLE, m, now) };
}

type ChangedStats = Omit<StatsResponse, 'models'> & { model_names: string[]; changed: ModelStats[] };

// A stats message: the full all-time body replaces the held one; the changed form replaces rows by model name.
// A changed form with nothing held is ignored: every stream starts with the full body.
export function applyStats(held: StatsResponse | null, payload: StatsResponse | ChangedStats): StatsResponse | null {
  if (!('changed' in payload)) return payload;
  if (!held) return held;
  const { model_names, changed, ...envelope } = payload;
  const byName = new Map(held.models.map(m => [m.name, m]));
  for (const row of changed) byName.set(row.name, row);
  return { ...envelope, models: model_names.flatMap(name => byName.get(name) ?? []) };
}

// Milliseconds per character of a reason: 25 times the table's pace (1 when absent), faster for a long reason, so it ends
// inside the engine's longest reasoning pause plus the pause after the action (10 s + 5 s, engine/api/table.go) at any pace.
export const typingMs = (chars: number, pace?: number) => (pace && pace > 0 ? pace : 1) * Math.min(25, 15000 / Math.max(chars, 1));

// Where the typing of `text` stands at `now`: the characters already due since this turn's reason first began (`began`,
// kept outside any one panel), so a panel that mounts mid-reason (the layout switch remounts the caption or the
// reasoning panel) resumes where the other stopped instead of retyping from the first character. One past the end once
// it is done, however long the reason has been on screen. The record is keyed by the turn (`key`: the hand number and
// the turn), not by the words: another turn that says the same words types afresh.
export const typedSoFar = (text: string, key: string, began: { key: string; at: number } | null, now: number, pace?: number) => {
  if (!key || !began || began.key !== key) return 0;
  return Math.min(text.length + 1, Math.floor((now - began.at) / typingMs(text.length, pace)));
};

// The tables as their messages arrived, ahead of React's commit of them (useGameState calls arrive on each message). A
// transition render (the stats' mount) keeps a stream update waiting until it commits, up to a second on a slow phone;
// the figures drawn each second (useSecondsDraw) read the time from here, so a move that has arrived holds its clock at
// once and a new deal time counts at once, whatever React is still rendering. Every table's, so each copy of a table
// (the focused one, the overview's) finds its own.
const arrivedClocks: Clock[] = []; // the last few turns' clocks as they arrived, newest last, any table
const dealChains = new Map<string, number[]>(); // each table's last few deal times as they arrived, newest last
const recent = <T>(xs: T[], x: T, n: number) => { if (xs.at(-1) !== x) { xs.push(x); if (xs.length > n) xs.shift(); } };
export function arrive(t: Tables) {
  for (const [key, v] of Object.entries(t)) {
    if (v.clock) recent(arrivedClocks, v.clock, 32);
    if (v.dealAt !== null) { const c = dealChains.get(key) ?? []; recent(c, v.dealAt, 8); dealChains.set(key, c); }
  }
}
const sameTurn = (a: Clock, b: Clock) => a.received === b.received && a.budgetMs === b.budgetMs && a.elapsedMs === b.elapsedMs;
// The newest state of the committed clock `c`'s turn that has arrived (its move may have stopped it), else `c`.
export function arrivedClock(c: Clock): Clock {
  for (let i = arrivedClocks.length - 1; i >= 0; i--) if (sameTurn(arrivedClocks[i], c)) return arrivedClocks[i];
  return c;
}
// The next deal's time as it last arrived for the table whose committed deal time is `d` (an outage's state may have
// moved it), else `d`.
export function arrivedDealAt(d: number) {
  for (const c of dealChains.values()) if (c.includes(d)) return c.at(-1)!;
  return d;
}
