import type { GameStatePayload, MovePayload, StreamFrame, TablePayload, TurnPayload } from '../../src/lib/contract';

export const rowOf = (state: unknown, more: Partial<TablePayload> = {}): TablePayload => ({ startingStack: 0, state: state as GameStatePayload, turn: null, notice: null, buttonCards: [], buttonWinner: null, ...more });

export const turnOf = (turn: number, playerIdx: number, playerName: string, more: Partial<TurnPayload> = {}): TurnPayload => ({ turn, playerIdx, playerName, budgetMs: 45_000, startedAt: 0, ...more });

export const moveOf = (action: string, amount: number, reason: string, more: Partial<MovePayload> = {}): MovePayload => ({ at: 0, action, amount, reason, ...more });

export const frameOf = (tables: Record<string, TablePayload>, now = 0, more: Partial<StreamFrame> = {}): StreamFrame => ({ now, tables, ...more });
