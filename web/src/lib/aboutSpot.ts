import type { GameState } from './api';
import type { DisplayState } from './stream';

export type Spot = { lit: number[]; on: number | null };
export const NO_SPOT: Spot = { lit: [], on: null };

export function spotlight(gs: GameState | null, d: DisplayState | null): Spot {
  if (!gs) return NO_SPOT;
  const lit = gs.players.flatMap((p, i) => (p.name ? [i] : []));
  if (gs.street === 'complete') return { lit, on: null };
  const acting = d && (d.phase === 'thinking' || d.phase === 'reasoning') ? d.playerIdx : gs.currentPlayerIdx;
  return { lit, on: lit.includes(acting) ? acting : null };
}

export const sameSpot = (a: Spot, b: Spot) => a.on === b.on && a.lit.length === b.lit.length && a.lit.every((x, i) => x === b.lit[i]);

export type SeatLight = 'spot' | 'lit' | 'even';
export const seatLight = (s: Spot, seat: number): SeatLight | null => (!s.lit.includes(seat) ? null : s.on === null ? 'even' : s.on === seat ? 'spot' : 'lit');
