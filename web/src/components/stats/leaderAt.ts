import { type ModelStats, leaderBy } from '@/lib/stats';
import { type AtTable, type Timeline, resultAt } from '@/components/replay/timeline';

export function leaderAt(tl: Timeline | null, models: ModelStats[], hand: number | null, at?: AtTable) {
  if (hand !== null && !tl) return null;
  return leaderBy(models.map(m => ({ m, ...(hand === null ? m : resultAt(tl!, m, hand, at)) })));
}
