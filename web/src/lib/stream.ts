import type { ButtonCardPayload, GameState, TableNoticePayload } from './api';
import type { LegalAction, ParsedAction, StatsChangePayload, StreamFrame, TablePayload, TurnPayload } from './contract';
import type { StatsResponse } from './stats';

type DisplayPhase = 'thinking' | 'reasoning' | 'revealed';

export interface DisplayState {
  phase: DisplayPhase;
  turn: number;
  playerIdx: number;
  playerName: string;
  reason: string | null;
  action: string | null;
  amount: number;
  legalActions?: LegalAction[];
  toCall?: number | null;
  prompt?: string;
  replies?: string[];
  parsed?: ParsedAction;
  status?: string;
  retried?: boolean;
}

export interface ButtonDetermination {
  cards: ButtonCardPayload[];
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
  off?: boolean;
}

export interface Clock {
  id: number;
  budgetMs: number;
  startedAt: number;
  stoppedAt: number | null;
  ahead: number;
}

export const clockKey = (c: Clock) => `${c.id}|${c.budgetMs}|${c.startedAt}|${c.stoppedAt}|${c.ahead}`;

export const clockMs = (c: Clock, now: number) => c.budgetMs - ((c.stoppedAt ?? now - c.ahead) - c.startedAt);

export const clockShare = (left: number, budgetMs: number) => Math.min(1, (left * 1000) / budgetMs);

export type Tables = Record<string, TableView>;

export const EMPTY_TABLE: TableView = { gameState: null, notice: null, display: null, clock: null, buttonDetermination: null, dealAt: null };

export function tableFor<T extends TableView>(tables: readonly (T & { key: string })[], focus: string | null, fallback: string): (T & { key: string }) | null {
  const focused = focus === null ? undefined : tables.find(t => t.key === focus);
  if (focused && !focused.off) return focused;
  if (focus !== null && !focused) return null;
  const running = runningTables(tables);
  return running.find(t => t.key === fallback) ?? running[0] ?? null;
}

export const runningTables = <T extends { off?: boolean }>(tables: readonly T[]) => tables.filter(t => !t.off);

let clockIds = 0;

const same = <T>(held: T | undefined, next: T): T => (held !== undefined && JSON.stringify(held) === JSON.stringify(next) ? held : next);

const displayOf = ({ move, applied, turn, playerIdx, playerName, legalActions, toCall, prompt }: TurnPayload): DisplayState => ({
  phase: !move ? 'thinking' : applied ? 'revealed' : 'reasoning',
  turn,
  playerIdx,
  playerName,
  reason: move?.reason ?? null,
  action: move?.action ?? null,
  amount: move?.amount ?? 0,
  ...(legalActions ? { legalActions } : {}),
  ...(toCall === undefined ? {} : { toCall }),
  ...(prompt ? { prompt } : {}),
  ...(move?.replies ? { replies: move.replies } : {}),
  ...(move?.parsed ? { parsed: move.parsed } : {}),
  ...(move?.status ? { status: move.status } : {}),
  ...(move?.retried ? { retried: true } : {}),
});

const buttonOf = ({ buttonCards, buttonWinner }: TablePayload): ButtonDetermination | null => (buttonCards.length || buttonWinner
  ? { cards: buttonCards, winnerName: buttonWinner?.playerName ?? null, isComplete: !!buttonWinner }
  : null);

const clockOf = (held: Clock | null | undefined, { budgetMs, startedAt, move }: TurnPayload, ahead: number): Clock | null => (budgetMs
  ? { id: held?.id ?? ++clockIds, budgetMs, startedAt, stoppedAt: move?.at ?? null, ahead: held?.ahead ?? ahead }
  : null);

function dealAtOf(held: TableView | undefined, { nextHandAt }: GameState, ahead: number) {
  if (!nextHandAt) return null;
  return held?.gameState?.nextHandAt === nextHandAt ? held.dealAt : nextHandAt + ahead;
}

function turnOf(held: TableView | undefined, turn: TurnPayload | null, ahead: number): Pick<TableView, 'display' | 'clock'> {
  if (!turn) return { display: null, clock: null };
  const was = held?.display?.turn === turn.turn && held.clock?.startedAt === turn.startedAt ? held : undefined;
  return { display: same(was?.display, displayOf(turn)), clock: same(was?.clock, clockOf(was?.clock, turn, ahead)) };
}

function viewOf(held: TableView | undefined, row: TablePayload, ahead: number): TableView {
  return {
    gameState: same(held?.gameState, row.state),
    notice: same(held?.notice, row.notice),
    ...turnOf(held, row.turn, ahead),
    buttonDetermination: same(held?.buttonDetermination, buttonOf(row)),
    dealAt: dealAtOf(held, row.state, ahead),
    ...(row.startingStack ? { startingStack: row.startingStack } : {}),
    ...(row.off ? { off: true } : {}),
  };
}

export function applyTables(tables: Tables, { all, now, tables: rows = {} }: StreamFrame, receivedAt: number): Tables {
  const views = Object.fromEntries(Object.entries(rows).map(([key, row]) => [key, viewOf(tables[key], row, receivedAt - now)]));
  return all ? views : { ...tables, ...views };
}

type Curve = [number, number][];

const withTail = (held: Curve | undefined, points: Curve, from: number | null | undefined) =>
  from === undefined || from === null ? points : [...(held ?? []).slice(0, from), ...points];

export function applyStats(held: StatsResponse | null, payload: StatsResponse | StatsChangePayload): StatsResponse | null {
  if (!('changed' in payload)) return payload;
  if (!held) return held;
  const { model_names, changed, tables, ...envelope } = payload;
  const byName = new Map(held.models.map(m => [m.name, m]));
  for (const { cumulative_bb_from, cumulative_aiev_bb_from, ...row } of changed) {
    const was = byName.get(row.name);
    byName.set(row.name, {
      ...row,
      cumulative_bb: withTail(was?.cumulative_bb, row.cumulative_bb, cumulative_bb_from),
      cumulative_aiev_bb: withTail(was?.cumulative_aiev_bb, row.cumulative_aiev_bb, cumulative_aiev_bb_from),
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
