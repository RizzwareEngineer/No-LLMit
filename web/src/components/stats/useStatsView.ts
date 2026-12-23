import { useMemo, useState } from 'react';
import { useTimeline } from '@/components/replay/useTimeline';
import { atHands, timelineDue } from '@/components/replay/replay';
import { useReplay } from '@/components/replay/replayPlayer';
import { type LiveTable, type StatsResponse, statsFields } from '@/lib/stats';
import { useTabVisible } from '@/lib/visible';

export type StatsProps = { stats: StatsResponse | null; error: string | null; tables?: LiveTable[] };
export type StatsView = ReturnType<typeof useStatsView>;

function useTimelineAsk(hands: number | undefined, seen: boolean, near: boolean) {
  const shown = useTabVisible();
  const replaying = useReplay(p => p < 1);
  const [asked, setAsked] = useState<number | undefined>();
  if (hands !== undefined && timelineDue(asked, hands, replaying) && shown && (seen || (asked === undefined && near))) setAsked(hands);
  return asked;
}

export function useStatsView({ stats, error }: StatsProps, seen: boolean, near: boolean) {
  const fields = useMemo(() => statsFields(stats), [stats]);
  const seatedNames = useMemo(() => fields.muField.map(m => m.name), [fields]);
  const fetched = useTimeline(useTimelineAsk(fields.hands, seen, near));
  const timeline = useMemo(() => atHands(fetched, fields.hands), [fetched, fields.hands]);
  return { stats, error, ...fields, seatedNames, timeline };
}
