'use client';

import LLMLogo from '@/components/LLMLogo';
import { ModelStats, leaderBy, netColor, signedBrief } from '@/lib/stats';
import { type AtTable, Timeline, matchupsAt, playedAt, sampleAt, useReplayHand } from '@/lib/timeline';
import { MUTED, TEXT } from '@/lib/tokens';

export function leaderAt(tl: Timeline | null, models: ModelStats[], hand: number | null, at?: AtTable) {
  if (hand !== null && !tl) return null;
  if (at) return leaderBy((hand === null ? models : matchupsAt(tl!, models, hand, at)).map(m => ({ m, hands: m.hands, bb100: m.bb100 })));
  const rows = models.map(m => {
    const hands = hand === null ? m.hands : Math.floor(playedAt(tl!, m.name, hand));
    return { m, hands, bb100: hand === null ? m.bb100 : hands ? (sampleAt(m.cumulative_bb, [hands])[0] / hands) * 100 : 0 };
  });
  return leaderBy(rows);
}

export function Leader({ tl, models, at }: { tl: Timeline | null; models: ModelStats[]; at?: AtTable }) {
  const hand = useReplayHand(tl);
  const shown = hand === null ? ' all time' : '';
  const top = leaderAt(tl, models, hand, at);
  if (!top) return null;
  return (
    <span className="flex items-center gap-s2 min-w-0 whitespace-nowrap tabular-nums text-body" style={{ color: TEXT }}>
      <span style={{ color: MUTED }}>Leader</span>
      <LLMLogo model={top.m.name} size={18} />
      <span translate="no" className="font-bold truncate">{top.m.name}</span>
      <span className="font-bold shrink-0" style={{ color: netColor(top.bb100) }}>{signedBrief(top.bb100)} bb/100{shown}</span>
    </span>
  );
}
