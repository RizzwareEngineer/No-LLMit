import type { KeyedTable } from '@/lib/tables';
import { type Dir, neighbourKey, tableLabel } from './tableGrid';
import { CONTROL_BORDER, DPAD_CELL } from '@/lib/controls';
import { HEAD } from '@/lib/stageFit';
import { TEXT } from '@/lib/tokens';

const DPAD_DIRS: readonly Dir[] = ['up', 'left', 'right', 'down'];
export type DpadArrow = { dir: Dir; label: string | null; to: string | null };

export function dpadOf(rows: readonly (readonly string[])[], key: string | null, tables: readonly KeyedTable[]): DpadArrow[] {
  return DPAD_DIRS.map(dir => {
    const next = key ? neighbourKey(rows, key, dir) : null, table = tables.find(t => t.key === next);
    return { dir, label: table ? tableLabel(table) : null, to: table && !table.off ? table.key : null };
  });
}

const AWAY: Record<Dir, string> = { up: 'above', down: 'below', left: 'to the left', right: 'to the right' };
export const noTableName = (dir: Dir) => `No table ${AWAY[dir]}`;

export const CENTRE = 'All tables';
export type DpadHot = Dir | 'centre' | null;
export const dpadLabelOf = (targets: readonly { dir: Dir; label: string | null }[], hot: DpadHot) =>
  hot === 'centre' ? CENTRE : targets.find(t => t.dir === hot)?.label ?? null;
export const dpadLabels = (targets: readonly { label: string | null }[]) => [...new Set([CENTRE, ...targets.flatMap(t => (t.label ? [t.label] : []))])];

export const DPAD_BOX = 3 * DPAD_CELL + 2 * CONTROL_BORDER;
export const DPAD_TOP = (HEAD.title + HEAD.gap + HEAD.status - DPAD_BOX) / 2;

export const DPAD_INK = { on: TEXT, off: 'rgba(55, 53, 47, 0.22)' } as const;
