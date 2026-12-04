'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import StatsTable, { SLIDE, type TableView } from '@/components/StatsTable';
import { ModelStats } from '@/lib/stats';
import { type AtTable, Timeline, matchupsAt, profilesAt, syncAttrs, useReplayHand, useReplaySnap } from '@/lib/timeline';

export function AtHand({ tl, models, at, children }: { tl: Timeline | null; models: ModelStats[]; at?: AtTable; children: (models: ModelStats[], hand: number | null) => React.ReactNode }) {
  const hand = useReplayHand(tl);
  const shown = useMemo(() => (hand === null ? models : matchupsAt(tl!, models, hand, at)), [tl, models, hand, at]);
  return children(shown, hand);
}

function useProfilesAt(tl: Timeline | null, models: ModelStats[]) {
  const want = useReplaySnap(tl);
  const [i, setI] = useState(want);
  const at = useRef(0);
  useEffect(() => {
    if (want === i) return;
    const t = setTimeout(() => { at.current = performance.now(); setI(want); }, Math.max(0, at.current + SLIDE_MS - performance.now()));
    return () => clearTimeout(t);
  }, [want, i]);
  return useMemo(
    () => (i === null ? { shown: models, pending: [], hand: null } : { ...profilesAt(tl!, models, i), hand: i < 0 ? 0 : tl!.snaps[i] }),
    [tl, models, i],
  );
}

export function SyncedProfiles({ tl, models, seated, mini = false, snap = false, view }: { tl: Timeline | null; models: ModelStats[]; seated?: string[]; mini?: boolean; snap?: boolean; view: [TableView, React.Dispatch<React.SetStateAction<TableView>>] }) {
  const { shown, pending, hand } = useProfilesAt(tl, models);
  return <div {...syncAttrs(tl, hand)} className="contents"><StatsTable models={shown} seated={seated} pending={pending} mini={mini} snap={snap} view={view} /></div>;
}

const SLIDE_MS = SLIDE.duration * 1000 + 20;
