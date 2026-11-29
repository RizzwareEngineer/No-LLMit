import type { TableView, Tables } from '@/lib/stream';
import type { Dir } from '@/lib/tableGrid';

export type KeyedTable = TableView & { key: string };

export const STEP: Record<Dir, [number, number]> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

const keyed = new WeakMap<TableView, KeyedTable>();
const withKey = (key: string, t: TableView) => {
  let k = keyed.get(t);
  if (!k) keyed.set(t, (k = { ...t, key }));
  return k;
};

export const keyedTables = (tables: Tables): KeyedTable[] => Object.entries(tables).map(([key, t]) => withKey(key, t));
