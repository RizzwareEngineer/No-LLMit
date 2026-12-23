import { type TableView, type Tables, runningTables } from './stream';

export const SEATS = 9;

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

export function specOfKey(key: string) {
  const m = key.match(/^(\d+)-(\d+)-(\d+)bb$/);
  return m ? { smallBlind: +m[1], bigBlind: +m[2], depth: +m[3] } : null;
}

export function byStakesThenDepth(a: string, b: string) {
  const x = specOfKey(a), y = specOfKey(b);
  if (!x || !y) return x ? -1 : y ? 1 : 0;
  return x.bigBlind - y.bigBlind || x.smallBlind - y.smallBlind || x.depth - y.depth;
}

export const sortKeys = (keys: readonly string[]) => [...keys].sort(byStakesThenDepth);
