import { placeOf } from './tableGrid';

export type Phase = 'grow' | 'fill' | 'hold' | 'empty' | 'shrink' | 'leave' | 'push';
export type Move = { phase: Phase; from: string | null; to: string | null };
export type Way = { shown: string | null | undefined; move: Move | null; landing: boolean; ready: boolean };
export type Wish = { on: boolean; target: string | null; landing: boolean };
export type WayEvent = ({ kind: 'wish' } & Wish) | { kind: 'done' | 'land' | 'warm' };

export const NO_OVERVIEW: Way = { shown: undefined, move: null, landing: false, ready: false };

const AFTER: Record<Phase, Phase | null> = { grow: 'fill', fill: null, hold: 'empty', empty: 'shrink', shrink: null, leave: 'push', push: null };

export const targetOf = (param: string | null, keys: readonly string[]) => (param && (!keys.length || keys.includes(param)) ? param : null);

const moveTo = (from: string | null, to: string | null): Move | null =>
  from === to ? null : { phase: from === null ? 'grow' : to === null ? 'hold' : 'leave', from, to };

function towards(way: Way, { on, target, landing }: Wish): Way {
  if (!on) return way.shown === undefined ? way : { ...NO_OVERVIEW, ready: way.ready };
  const shown = way.shown === undefined ? target : way.shown;
  const move = way.move ?? moveTo(shown, target);
  const next = {
    shown,
    move,
    landing: move && move.from !== null ? way.landing : landing && target !== null,
    ready: way.ready || !landing || !!move,
  };
  return next.shown === way.shown && next.move === way.move && next.landing === way.landing && next.ready === way.ready ? way : next;
}

export function wayAfter(way: Way, event: WayEvent): Way {
  if (event.kind === 'wish') return towards(way, event);
  if (event.kind === 'warm') return way.ready ? way : { ...way, ready: true };
  if (!way.move) return way;
  const phase = event.kind === 'done' ? AFTER[way.move.phase] : null;
  return phase ? { ...way, move: { ...way.move, phase } } : { ...way, shown: way.move.to, move: null };
}

export const hasOverview = (way: Way) => way.shown !== undefined;

export const zoomOf = ({ move }: Way) => (!move || (move.from !== null && move.to !== null) ? null : move.from === null ? 'in' : 'out');

export const overviewSeen = (way: Way) => way.shown === null || zoomOf(way) === 'out';

export const onlyOverview = ({ shown, move }: Way) => shown === null && !move;

export const tableOnStage = ({ shown, move }: Way) =>
  move ? (move.from === null || move.phase === 'push' ? move.to : move.from) : shown ?? null;

export const tableOfArrows = ({ shown, move }: Way) => shown ?? (move?.phase === 'fill' ? move.to : null);

export const textSeen = ({ shown, move }: Way) =>
  move ? move.phase !== 'grow' && move.phase !== 'empty' && move.phase !== 'shrink' : shown !== null;

export const reopens = ({ move }: Way) => (move?.phase === 'empty' || move?.phase === 'shrink' ? move.from : null);

export function directionOf(rows: readonly (readonly string[])[], from: string, to: string): readonly [number, number] {
  const a = placeOf(rows, from), b = placeOf(rows, to);
  return a && b ? [Math.sign(b[0] - a[0]), Math.sign(b[1] - a[1])] : [1, 0];
}
