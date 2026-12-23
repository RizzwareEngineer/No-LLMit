import type { Tile } from '@/lib/statsScreens';

type Point = readonly [number, number];
export type TileState = {
  tile: Tile | null;
  front: Tile | null;
  phase: 'rest' | 'opening' | 'opened' | 'fading' | 'closing';
  clicksFrom: number;
  stillAt: Point | null;
  waiting: (() => void) | null;
};
export type TileStep =
  | { type: 'open'; tile: Tile; pointer: Point }
  | { type: 'grown'; at: number }
  | { type: 'close'; pointer: Point }
  | { type: 'faded' }
  | { type: 'settled'; at: number }
  | { type: 'pointer moved'; to: Point }
  | { type: 'wait'; run: () => void }
  | { type: 'waited' }
  | { type: 'out of sight' };

export const ALL_SMALL: TileState = { tile: null, front: null, phase: 'rest', clicksFrom: 0, stillAt: null, waiting: null };

const stillFrom = (s: TileState, tile: Tile, pointer: Point) => (tile === 'race' ? s.stillAt : pointer);

function pointerMoved(s: TileState, [x, y]: Point): TileState {
  return s.stillAt && (s.stillAt[0] !== x || s.stillAt[1] !== y) ? { ...s, stillAt: null } : s;
}

function settled(s: TileState, at: number): TileState {
  if (s.phase === 'opened') return { ...s, phase: 'rest' };
  return s.phase === 'closing' ? { ...s, phase: 'rest', clicksFrom: at } : s;
}

export function tileStep(s: TileState, step: TileStep): TileState {
  switch (step.type) {
    case 'open':
      return s.phase !== 'rest' || s.tile ? s : { ...s, tile: step.tile, front: step.tile, phase: 'opening', stillAt: stillFrom(s, step.tile, step.pointer) };
    case 'grown':
      return s.phase === 'opening' ? { ...s, phase: 'opened', clicksFrom: step.at } : s;
    case 'close':
      return s.phase !== 'rest' || !s.tile ? s : { ...s, phase: 'fading', stillAt: stillFrom(s, s.tile, step.pointer) };
    case 'faded':
      return s.phase === 'fading' ? { ...s, tile: null, phase: 'closing' } : s;
    case 'settled':
      return settled(s, step.at);
    case 'pointer moved':
      return pointerMoved(s, step.to);
    case 'wait':
      return s.phase === 'rest' ? s : { ...s, waiting: step.run };
    case 'waited':
      return s.waiting ? { ...s, waiting: null } : s;
    case 'out of sight':
      return s.tile ? { ...s, tile: null } : s;
  }
}

export const isBare = ({ phase }: TileState) => phase === 'opening' || phase === 'fading' || phase === 'closing';
export const clickCounts = (s: TileState, at: number) => !isBare(s) && at >= s.clicksFrom;
export const placeOf = ({ tile }: TileState, of: Tile) => (tile === null ? 'small' : tile === of ? 'open' : 'covered');
export const scrollsIn = ({ tile, phase }: TileState, of: Tile) => tile === of && phase !== 'opening';

export function roomMarks(s: TileState): Record<`data-${string}`, string | null> {
  const to = s.phase === 'opening' || s.phase === 'opened' ? s.front : 'overview';
  return { 'data-glide': s.phase === 'rest' ? null : to, 'data-bare': isBare(s) ? '' : null, 'data-still': s.stillAt ? '' : null };
}
