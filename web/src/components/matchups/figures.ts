import type { MatchupRow } from '@/components/matchups/matchups';
import { fitFigure } from '@/lib/format';

export type Figures = Record<string, string>;
const PAD = 2.5;

export function figuresOf(rows: MatchupRow[], cellWidth: number, text: number, total?: { room: number; text: number }): Figures {
  const inside = cellWidth - 1, room = inside - 2 * PAD;
  return Object.fromEntries(rows.flatMap(row => [
    ...row.cells.flatMap(({ key, met }) => (met ? [[key, fitFigure(met.bb, room, text, inside)]] : [])),
    ...(total && !row.total.none ? [[row.total.key, fitFigure(row.total.bb, total.room, total.text)]] : []),
  ]));
}

export const changedFigures = (was: Figures, now: Figures) => new Set(Object.keys(now).filter(key => key in was && was[key] !== now[key]));
