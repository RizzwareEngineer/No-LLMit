export const SEATS = 9;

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
