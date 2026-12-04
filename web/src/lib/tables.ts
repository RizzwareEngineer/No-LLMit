import type { TableView, Tables } from '@/lib/stream';

export type KeyedTable = TableView & { key: string };

const keyed = new WeakMap<TableView, KeyedTable>();
const withKey = (key: string, t: TableView) => {
  let k = keyed.get(t);
  if (!k) keyed.set(t, (k = { ...t, key }));
  return k;
};

export const keyedTables = (tables: Tables): KeyedTable[] => Object.entries(tables).map(([key, t]) => withKey(key, t));
