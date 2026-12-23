import { type ModelStats, leaderBy } from '@/lib/stats';
import { type AtTable, type Timeline, matchupsAt, playedAt, sampleAt } from '@/components/replay/timeline';

export function leaderAt(tl: Timeline | null, models: ModelStats[], hand: number | null, at?: AtTable) {
  if (hand !== null && !tl) return null;
  if (at) return leaderBy((hand === null ? models : matchupsAt(tl!, models, hand, at)).map(m => ({ m, hands: m.hands, bb100: m.bb100 })));
  return leaderBy(models.map(m => {
    if (hand === null) return { m, hands: m.hands, bb100: m.bb100 };
    const hands = Math.floor(playedAt(tl!, m.name, hand));
    return { m, hands, bb100: hands ? (sampleAt(m.cumulative_bb, [hands])[0] / hands) * 100 : 0 };
  }));
}
