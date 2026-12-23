import { type ModelStats, ciHalf } from '@/lib/stats';
import { sampleAt } from '@/lib/timeline';

export type Points = [number, number][];

export const W = 1220, H = 470;

export type Metric = 'bb100' | 'chips' | 'bb';

export function series(m: ModelStats, metric: Metric, bigBlind = 1, ev = false): Points {
  const curve = ev ? m.cumulative_aiev_bb : m.cumulative_bb;
  if (metric === 'bb100') return curve.map(([n, v]) => [n, n ? (v / n) * 100 : 0]);
  const k = metric === 'chips' ? bigBlind : 1;
  return curve.map(([n, v]) => [n, v * k]);
}

export function band(m: ModelStats, n: number) {
  return ((ciHalf(m) ?? 0) * Math.sqrt(m.hands * n)) / 100;
}

export const settledFrom = (longest: number) => Math.min(100, longest / 4);

export function fitRange(values: number[]): [number, number] {
  if (!values.length) return [-1, 1];
  const [lo, hi] = [Math.min(...values), Math.max(...values)];
  const air = hi - lo < 1e-9 ? Math.max(1, Math.abs(hi) * 0.1) : (hi - lo) * 0.08;
  return [lo - air, hi + air];
}

export function within(points: Points, from: number, to: number): Points {
  if (!points.length) return [];
  const [a, b] = [Math.max(from, points[0][0]), Math.min(to, points.at(-1)![0])];
  if (a > b) return [];
  const [va, vb] = sampleAt(points, [a, b]);
  return [[a, va], ...points.filter(([n]) => n > a && n < b), [b, vb]];
}
