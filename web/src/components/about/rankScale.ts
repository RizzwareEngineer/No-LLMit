import type { ModelStats } from '@/lib/stats';

export function rankScale(rows: readonly Pick<ModelStats, 'bb100' | 'bb100_ci'>[]): [number, number] {
  const cap = Math.max(100, 4 * Math.max(0, ...rows.map(m => Math.abs(m.bb100))));
  let lo = Math.max(-cap, Math.min(0, ...rows.flatMap(m => [m.bb100, m.bb100_ci?.[0] ?? 0])));
  let hi = Math.min(cap, Math.max(0, ...rows.flatMap(m => [m.bb100, m.bb100_ci?.[1] ?? 0])));
  if (hi - lo < 1e-9) { lo = -1; hi = 1; }
  const air = (hi - lo) / 20;
  return [lo - air, hi + air];
}
