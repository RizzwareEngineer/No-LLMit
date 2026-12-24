'use client';

import { useMemo } from 'react';
import { useReplayHand } from '@/components/replay/replayPlayer';
import { type ModelStats, leaderBy } from '@/lib/stats';
import { type AtTable, type Timeline, matchupsAt, syncAttrs } from '@/components/replay/timeline';

type Props = { tl: Timeline | null; models: ModelStats[]; at?: AtTable; table: string; children: (models: ModelStats[], leader: string | undefined) => React.ReactNode };

export function SyncedMatchups({ tl, models, at, table, children }: Props) {
  const hand = useReplayHand(tl);
  const shown = useMemo(() => (hand === null ? models : matchupsAt(tl!, models, hand, at)), [tl, models, hand, at]);
  return (
    <div {...syncAttrs(tl, hand)} data-mu-table={table} className="contents">
      {children(shown, leaderBy(shown)?.name)}
    </div>
  );
}
