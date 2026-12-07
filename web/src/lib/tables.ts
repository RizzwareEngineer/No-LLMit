import { type TableView, type Tables, runningTables } from '@/lib/stream';

export type KeyedTable = TableView & { key: string };

const keyed = new WeakMap<TableView, KeyedTable>();
const withKey = (key: string, t: TableView) => {
  let k = keyed.get(t);
  if (!k) keyed.set(t, (k = { ...t, key }));
  return k;
};

export const keyedTables = (tables: Tables): KeyedTable[] => {
  const all = Object.entries(tables).map(([key, t]) => withKey(key, t));
  return runningTables(all).length ? all : [];
};
