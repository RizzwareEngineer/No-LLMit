'use client';

import LLMLogo from '@/components/LLMLogo';
import { Segmented } from '@/components/ui';
import { leaderAt } from '@/components/stats/leaderAt';
import type { MatchupsTable } from '@/components/stats/useMatchupsTable';
import { signedBrief } from '@/lib/format';
import { useReplayHand } from '@/lib/replayPlayer';
import { type ModelStats, netColor } from '@/lib/stats';
import type { AtTable, Timeline } from '@/lib/timeline';
import { MUTED, TEXT } from '@/lib/tokens';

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

export function TableAndLeader({ tl, table: { picked, lineupOf, options, pick }, className }: { tl: Timeline | null; table: MatchupsTable; className: string }) {
  return (
    <>
      <div className={`flex min-w-0 items-center text-body ${className}`} style={{ color: MUTED }}>
        <span className="shrink-0">Table</span>
        <Segmented label="Table" options={options} value={picked} onChange={pick} />
      </div>
      <Leader tl={tl} {...lineupOf(picked)} />
    </>
  );
}
