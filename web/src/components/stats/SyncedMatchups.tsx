'use client';

import { useMemo } from 'react';
import { leaderAt } from '@/components/stats/leaderAt';
import { useReplayHand } from '@/lib/replayPlayer';
import type { ModelStats } from '@/lib/stats';
import { type AtTable, type Timeline, matchupsAt, syncAttrs } from '@/lib/timeline';

type Props = { tl: Timeline | null; models: ModelStats[]; at?: AtTable; table: string; children: (models: ModelStats[], leader: string | undefined) => React.ReactNode };

export function SyncedMatchups({ tl, models, at, table, children }: Props) {
  const hand = useReplayHand(tl);
  const shown = useMemo(() => (hand === null ? models : matchupsAt(tl!, models, hand, at)), [tl, models, hand, at]);
  return (
    <div {...syncAttrs(tl, hand)} data-mu-table={table} className="contents">
      {children(shown, leaderAt(tl, shown, hand, at)?.m.name)}
    </div>
  );
}
