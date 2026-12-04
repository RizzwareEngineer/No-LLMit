import type { GameState } from './api';

export type Spot = { lit: number[]; on: number | null };
export const NO_SPOT: Spot = { lit: [], on: null };

export const everySeat = (gs: GameState | null): Spot => ({ lit: gs ? gs.players.flatMap((p, i) => (p.name ? [i] : [])) : [], on: null });

export type SeatLight = 'spot' | 'lit' | 'even';
export const seatLight = (s: Spot, seat: number): SeatLight | null => (!s.lit.includes(seat) ? null : s.on === null ? 'even' : s.on === seat ? 'spot' : 'lit');
