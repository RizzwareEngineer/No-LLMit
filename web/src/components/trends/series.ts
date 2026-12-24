import { type ModelStats, ciHalf } from '@/lib/stats';

export const RATE_FROM = 20;
export const SCALE_FROM = 100;
export const settledFrom = (longest: number, usual: number) => Math.min(usual, longest / 4);

export const W = 1220, H = 470;

export type Metric = 'bb100' | 'chips' | 'bb';

export function series(m: ModelStats, metric: Metric, bigBlind = 1, ev = false): [number, number][] {
  const curve = ev ? m.cumulative_aiev_bb : m.cumulative_bb;
  if (metric === 'bb100') return curve.map(([n, v]) => [n, n ? (v / n) * 100 : 0]);
  const k = metric === 'chips' ? bigBlind : 1;
  return curve.map(([n, v]) => [n, v * k]);
}

export function band(m: ModelStats, n: number) {
  return ((ciHalf(m) ?? 0) * Math.sqrt(m.hands * n)) / 100;
}

export function robustRange(vs: number[], keep: number[] = [], must: number[] = []): [number, number] {
  const s = (vs.some(Number.isFinite) ? vs : keep).filter(Number.isFinite).sort((p, q) => p - q);
  if (!s.length) return [-1, 1];
  const q = (f: number) => s[Math.round(f * (s.length - 1))];
  const [q0, q1] = [q(0.05), q(0.95)], reach = Math.max(q1 - q0, 1e-9);
  const near = keep.filter(v => v >= q0 - reach && v <= q1 + reach);
  let [lo, hi] = [Math.min(q0, ...near, ...must), Math.max(q1, ...near, ...must)];
  if (hi - lo < 1e-9) [lo, hi] = [lo - 1, hi + 1];
  const air = (hi - lo) * 0.08;
  return [lo - air, hi + air];
}

export function fitFrom(share: number): { lines: number; evs: number } {
  const f = Math.min(1, Math.max(0, share));
  return { lines: 0.75 * f, evs: f * f };
}
