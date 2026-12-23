'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { SLIDE } from '@/components/profiles/look';
import { FIRST_VIEW } from '@/components/profiles/view';
import Profiles from '@/components/profiles/Profiles';
import type { StatsView } from './useStatsView';
import { useReplaySnap } from '@/components/replay/replayPlayer';
import type { ModelStats } from '@/lib/stats';
import { type Timeline, lastAtOrBefore, profilesAt, syncAttrs } from '@/components/replay/timeline';

const SLIDE_MS = SLIDE.duration * 1000 + 20;

function useProfilesAt(tl: Timeline | null, models: ModelStats[]) {
  const want = useReplaySnap(tl);
  const [snap, setSnap] = useState(want);
  const at = useRef(0);
  useEffect(() => {
    if (want === snap) return;
    const t = setTimeout(() => { at.current = performance.now(); setSnap(want); }, Math.max(0, at.current + SLIDE_MS - performance.now()));
    return () => clearTimeout(t);
  }, [want, snap]);
  const i = snap === null ? null : lastAtOrBefore(tl!.snaps, snap);
  return useMemo(
    () => (i === null ? { shown: models, pending: [], hand: null } : { ...profilesAt(tl!, models, i), hand: i < 0 ? 0 : tl!.snaps[i] }),
    [tl, models, i],
  );
}

export function SyncedProfiles({ view: { timeline, models, seated }, mini = false }: { view: StatsView; mini?: boolean }) {
  const table = useState(FIRST_VIEW);
  const { shown, pending, hand } = useProfilesAt(timeline, models);
  return <div {...syncAttrs(timeline, hand)} className="contents"><Profiles models={shown} seated={seated} pending={pending} mini={mini} view={table} /></div>;
}
