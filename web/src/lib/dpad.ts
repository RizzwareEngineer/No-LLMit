import { type Dir, neighbourKey } from './tableGrid';

export const DPAD_DIRS: readonly Dir[] = ['up', 'left', 'right', 'down'];
export type DpadTarget = { dir: Dir; key: string | null };

export function dpadOf(rows: readonly (readonly string[])[] | null, key: string | null): DpadTarget[] {
  return DPAD_DIRS.map(dir => ({ dir, key: rows && key ? neighbourKey(rows, key, dir) : null }));
}

const AWAY: Record<Dir, string> = { up: 'above', down: 'below', left: 'to the left', right: 'to the right' };
export const noTableName = (dir: Dir) => `No table ${AWAY[dir]}`;
