import { type Dir, neighbourKey } from './tableGrid';
import { CONTROL_BORDER, DPAD_CELL } from './controls';
import { TEXT } from './tokens';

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

export const DPAD_BOX = 3 * DPAD_CELL + 2 * CONTROL_BORDER;
export const dpadTop = (band: number) => (band - DPAD_BOX) / 2;

export const DPAD_INK = { on: TEXT, off: 'rgba(55, 53, 47, 0.22)' } as const;
