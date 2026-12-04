import type { ButtonCardPayload, ButtonWinnerPayload, GameState, LLMActionPayload, LLMThinkingPayload, ServerMessage, TableNoticePayload } from './api';
import type { SnapshotTable as StreamSnapshotTable, TablePnLPayload } from './contract';
import type { ModelStats, StatsResponse } from './stats';

type DisplayPhase = 'thinking' | 'reasoning' | 'revealed';

export interface DisplayState {
  phase: DisplayPhase;
  turn: number;
  playerIdx: number;
  playerName: string;
  reason: string | null;
  action: string | null;
  amount: number;
  prompt?: string;
  reply?: string;
  status?: string;
  retried?: boolean;
}

export interface ButtonDetermination {
  cards: ButtonCardPayload[];
  winnerIdx: number | null;
  winnerName: string | null;
  isComplete: boolean;
}

export interface TableView {
  gameState: GameState | null;
  notice: TableNoticePayload | null;
  display: DisplayState | null;
  clock: Clock | null;
  buttonDetermination: ButtonDetermination | null;
  dealAt: number | null;
  startingStack?: number;
  pnl?: TablePnL;
}

type TablePnL = TablePnLPayload;

export interface Clock {
  id: number;
  budgetMs: number;
  elapsedMs: number;
  received: number;
  running: boolean;
  stoppedAt?: number;
}

export const clockKey = (c: Clock) => `${c.id}|${c.budgetMs}|${c.elapsedMs}|${c.received}|${c.running}|${c.stoppedAt}`;

export const clockMs = (c: Clock, now: number) => c.budgetMs - c.elapsedMs - ((c.running ? now : c.stoppedAt ?? now) - c.received);

export const clockShare = (left: number, budgetMs: number) => Math.min(1, (left * 1000) / budgetMs);

export type Tables = Record<string, TableView>;

export const EMPTY_TABLE: TableView = { gameState: null, notice: null, display: null, clock: null, buttonDetermination: null, dealAt: null };

export function tableFor<T extends TableView>(tables: readonly (T & { key: string })[], focus: string | null, fallback: string): (T & { key: string }) | null {
  if (focus !== null) return tables.find(t => t.key === focus) ?? null;
  return tables.find(t => t.key === fallback) ?? tables[0] ?? null;
}

type Turn = { type: 'llm_thinking' | 'llm_action'; payload: unknown };

type SnapshotTable = Omit<StreamSnapshotTable, 'turn' | 'startingStack'> & { startingStack?: number; turn: Turn | null };

let clockIds = 0;

function applyTurn(v: TableView, turn: Turn, now: number): TableView {
  if (turn.type === 'llm_thinking') {
    const p = turn.payload as LLMThinkingPayload;
    return {
      ...v,
      display: { phase: 'thinking', turn: p.turn, playerIdx: p.playerIdx, playerName: p.playerName, reason: null, action: null, amount: 0, ...(p.prompt ? { prompt: p.prompt } : {}) },
      clock: p.budgetMs ? { id: ++clockIds, budgetMs: p.budgetMs, elapsedMs: p.elapsedMs ?? 0, received: now, running: true } : null,
    };
  }
  const p = turn.payload as LLMActionPayload;
  const prompt = p.prompt || (v.display?.turn === p.turn ? v.display.prompt : undefined);
  return {
    ...v,
    clock: stopped(v.clock, now),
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
      ...(p.status ? { status: p.status } : {}),
      ...(p.retried ? { retried: true } : {}),
    },
  };
}

const dealAt = (g: GameState, now: number) => (g.nextHandInMs ? now + g.nextHandInMs : null);

const stopped = (c: Clock | null, now: number) => (c?.running ? { ...c, running: false, stoppedAt: now } : c);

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
  const kept = { ...base, display: d, clock: d && prev!.clock };
  const onScreen = s.turn.type === 'llm_thinking' ? d?.phase === 'thinking' : d?.phase === 'reasoning' || d?.phase === 'revealed';
  const v = onScreen ? kept : applyTurn(d?.phase === 'thinking' ? kept : base, s.turn, now);
  return s.turnApplied ? reveal(v, now) : v;
}

export function applyMessage(tables: Tables, m: ServerMessage, now: number): Tables {
  if (m.type === 'snapshot') {
    const snap = (m.payload as { tables: Record<string, SnapshotTable> }).tables;
    return Object.fromEntries(Object.entries(snap).map(([id, s]) => [id, fromSnapshot(tables[id], s, now)]));
  }
  if (!m.table) return tables;
  return { ...tables, [m.table]: applyTableMessage(tables[m.table] ?? EMPTY_TABLE, m, now) };
}

type RowChange = ModelStats & { cumulative_bb_from?: number | null; cumulative_aiev_bb_from?: number | null };
type ChangedStats = Omit<StatsResponse, 'models'> & { model_names: string[]; changed: RowChange[] };
type Curve = [number, number][];

const withTail = (held: Curve | undefined, points: Curve, from: number | null | undefined) =>
  from === undefined || from === null ? points : [...(held ?? []).slice(0, from), ...points];

export function applyStats(held: StatsResponse | null, payload: StatsResponse | ChangedStats): StatsResponse | null {
  if (!('changed' in payload)) return payload;
  if (!held) return held;
  const { model_names, changed, tables, ...envelope } = payload;
  const byName = new Map(held.models.map(m => [m.name, m]));
  for (const { cumulative_bb_from, cumulative_aiev_bb_from, ...row } of changed) {
    const was = byName.get(row.name);
    byName.set(row.name, {
      ...row,
      ...(row.cumulative_bb ? { cumulative_bb: withTail(was?.cumulative_bb, row.cumulative_bb, cumulative_bb_from) } : {}),
      ...(row.cumulative_aiev_bb ? { cumulative_aiev_bb: withTail(was?.cumulative_aiev_bb, row.cumulative_aiev_bb, cumulative_aiev_bb_from) } : {}),
    });
  }
  const byKey = new Map((held.tables ?? []).map(t => [t.key, t]));
  for (const t of tables ?? []) byKey.set(t.key, t);
  const merged = [...byKey.values()].sort((x, y) => (x.key < y.key ? -1 : x.key > y.key ? 1 : 0));
  return { ...envelope, ...(merged.length ? { tables: merged } : {}), models: model_names.flatMap(name => byName.get(name) ?? []) };
}

export const typingMs = (chars: number, pace?: number) => (pace && pace > 0 ? pace : 1) * Math.min(25, 15000 / Math.max(chars, 1));

export const typedSoFar = (text: string, key: string, began: { key: string; at: number } | null, now: number, pace?: number) => {
  if (!key || !began || began.key !== key) return 0;
  return Math.min(text.length + 1, Math.floor((now - began.at) / typingMs(text.length, pace)));
};

const arrivedClocks: Clock[] = [];
const dealChains = new Map<string, number[]>();
const recent = <T>(xs: T[], x: T, n: number) => { if (xs.at(-1) !== x) { xs.push(x); if (xs.length > n) xs.shift(); } };
export function arrive(t: Tables) {
  for (const [key, v] of Object.entries(t)) {
    if (v.clock) recent(arrivedClocks, v.clock, 32);
    if (v.dealAt !== null) { const c = dealChains.get(key) ?? []; recent(c, v.dealAt, 8); dealChains.set(key, c); }
  }
}
const sameTurn = (a: Clock, b: Clock) => a.id === b.id;
export function arrivedClock(c: Clock): Clock {
  for (let i = arrivedClocks.length - 1; i >= 0; i--) if (sameTurn(arrivedClocks[i], c)) return arrivedClocks[i];
  return c;
}
export function arrivedDealAt(d: number) {
  const ends = new Set([...dealChains.values()].filter(c => c.includes(d)).map(c => c.at(-1)!));
  return ends.size === 1 ? [...ends][0] : d;
}
