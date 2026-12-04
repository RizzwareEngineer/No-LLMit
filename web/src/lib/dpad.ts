import { type Dir, neighbourKey } from './tableGrid';
import { CONTROL_BORDER, DPAD_CELL } from './controls';

export const DPAD_DIRS: readonly Dir[] = ['up', 'left', 'right', 'down'];
export type DpadTarget = { dir: Dir; key: string | null };

export function dpadOf(rows: readonly (readonly string[])[] | null, key: string | null): DpadTarget[] {
  return DPAD_DIRS.map(dir => ({ dir, key: rows && key ? neighbourKey(rows, key, dir) : null }));
}

const AWAY: Record<Dir, string> = { up: 'above', down: 'below', left: 'to the left', right: 'to the right' };
export const noTableName = (dir: Dir) => `No table ${AWAY[dir]}`;

export const CENTRE = 'All tables';
export type DpadHot = Dir | 'centre' | null;
export const dpadOn = (tables: number, table: boolean) => tables > 1 && table;
export const dpadLabelOf = (targets: readonly { dir: Dir; label: string | null }[], hot: DpadHot) =>
  hot === 'centre' ? CENTRE : targets.find(t => t.dir === hot)?.label ?? null;
export const dpadLabels = (targets: readonly { label: string | null }[]) => [...new Set([CENTRE, ...targets.flatMap(t => (t.label ? [t.label] : []))])];

export const DPAD_BORDER = CONTROL_BORDER;
export const DPAD_VARS = {
  '--dpad-cell': `max(${DPAD_CELL}px, ${DPAD_CELL}px / var(--zk, 1))`,
  '--dpad-box': `calc(3 * var(--dpad-cell) + ${2 * DPAD_BORDER}px)`,
} as const;
export const dpadTopCss = (band: number) => `calc((${band}px - var(--dpad-box)) / 2)`;

export const DPAD_INK = { on: 'rgb(55, 53, 47)', off: 'rgba(55, 53, 47, 0.22)', face: 'rgb(255, 255, 255)' } as const;
