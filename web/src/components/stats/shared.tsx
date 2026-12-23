'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import LLMLogo from '@/components/LLMLogo';
import { Segmented } from '@/components/ui';
import StatsTable, { MINI_CHROME } from '@/components/StatsTable';
import { SLIDE } from '@/components/profiles/look';
import type { TableView } from '@/components/profiles/view';
import { NAMES, STRIP, TOTALS } from '@/components/matchups/size';
import { H, W } from '@/lib/series';
import { gaps, muColumn, muRow } from '@/lib/matrixFit';
import { SEATS } from '@/lib/constants';
import { defaultTableOf } from '@/lib/tableSwitches';
import { runningTables } from '@/lib/stream';
import { ALL_TABLES, ModelStats, StatsResponse, type LiveTable, leaderBy, netColor, statsFields, tableMatchups } from '@/lib/stats';
import { signedBrief } from '@/lib/format';
import { type AtTable, Timeline, lastAtOrBefore, matchupsAt, playedAt, profilesAt, sampleAt, syncAttrs } from '@/lib/timeline';
import { useReplay, useReplayHand, useReplaySnap } from '@/lib/replayPlayer';
import { useTimeline } from '@/hooks/useTimeline';
import { useTabVisible } from '@/lib/visible';
import { atHands, timelineDue } from '@/lib/replay';
import { MUTED, TEXT } from '@/lib/tokens';

export const ASIDE = 'flex flex-wrap items-center gap-x-s4 gap-y-s1 min-w-0';

const MARGIN = 'var(--top)';
const BELOW = 'var(--below)';
const A = (H / W).toFixed(5);
const ROOM = `(100svh - var(--spacing-bar) * var(--k, 1) - var(--bar-h, 0px) - ${MARGIN} - ${BELOW})`;
export const BLOCK = 'h-full w-full md:max-w-(--block-w) mx-auto flex flex-col justify-center';
const MU_SIDES = 32, MU_FRAME = 72;
const MU_V = MU_FRAME + STRIP;
export const BLOCK_VARS = {
  '--block-w': 'calc(var(--col-w, 1328px) / var(--k, 1))',
  '--p': `var(--prof-w, ${NAMES + MINI_CHROME}px)`,
  '--names': `var(--mu-names, ${NAMES}px)`,
  '--col2': 'calc(var(--block-w) - var(--p) - var(--spacing-s3))',
  '--mw': 'calc(var(--mu-w) - var(--names))',
  '--rows': `calc(${ROOM} - var(--spacing-s3))`,
  '--r1-max': `calc((var(--block-w) - 32px) * ${A} + 72px)`,
  '--row2': muRow('var(--rows)', 'var(--block-w)', 'var(--col2)', 'var(--block-w) - var(--spacing-s3)', 'var(--names)', MU_SIDES, MU_V, 'var(--r1-max)'),
  '--row1': 'min(var(--rows) - var(--row2), var(--r1-max))',
  '--mini-row': 'calc((var(--row2) - 72px) / 10)',
  '--block-h': 'calc(var(--row1) + var(--spacing-s3) + var(--row2))',
  '--mu-col': muColumn('var(--block-w) - var(--spacing-s3)', 'var(--row2)', 'var(--names)', MU_SIDES, MU_V, gaps(SEATS)),
  '--mu-w': `calc(var(--mu-col) - ${MU_SIDES}px)`,
  '--mu-h': `calc(var(--row2) - ${MU_FRAME}px)`,
  '--card-m': `calc(var(--block-w) - 32px - var(--names) - ${TOTALS}px)`,
  '--card-mh': `calc(var(--card-m) * tan(atan2(var(--row2) - ${MU_V}px, var(--mw))))`,
} as React.CSSProperties;
const WIDE_ROOM = `((100svh - var(--spacing-bar) * var(--k, 1) - var(--bar-h, 0px) - ${MARGIN} - ${BELOW}) / var(--sz, 1) - var(--rb, 0px))`;
export const WIDE_VARS = { ...BLOCK_VARS, '--block-w': 'calc(var(--col-w, 1328px) / var(--sz, 1))', '--rows': `calc(${WIDE_ROOM} - var(--spacing-s3))` } as React.CSSProperties;
export const WIDE = `pt-[calc(var(--spacing-bar)*var(--k,1)+var(--top))] pb-[calc(var(--below-edge)+var(--bar-h,0px))] md:[zoom:var(--sz,1)] md:[--bar-k:1] md:pt-[calc((var(--spacing-bar)*var(--k,1)+var(--top))/var(--sz,1))] md:pb-[calc((var(--below-edge)+var(--bar-h,0px))/var(--sz,1))]`;

export type StatsProps = { stats: StatsResponse | null; error: string | null; tables?: LiveTable[] };

export const useStatsFields = (data: StatsResponse | null) => useMemo(() => statsFields(data), [data]);

function useTimelineAsk(hands: number | undefined, seen: boolean, near: boolean) {
  const shown = useTabVisible();
  const replaying = useReplay(p => p < 1);
  const [asked, setAsked] = useState<number | undefined>();
  if (hands !== undefined && timelineDue(asked, hands, replaying) && shown && (seen || (asked === undefined && near))) setAsked(hands);
  return asked;
}

export function useLiveTimeline(hands: number | undefined, seen: boolean, near: boolean) {
  const fetched = useTimeline(useTimelineAsk(hands, seen, near));
  return useMemo(() => atHands(fetched, hands), [fetched, hands]);
}

export function useTableChoice(data: StatsResponse | null, tables: LiveTable[] | undefined) {
  const [want, setWant] = useState<string | null>(null);
  const live = useMemo(() => tables ?? [], [tables]);
  const running = runningTables(live);
  const main = defaultTableOf(running.map(t => t.key)) ?? ALL_TABLES;
  const key = want === ALL_TABLES || running.some(t => t.key === want) ? want! : main;
  const { bigBlind } = useStatsFields(data);
  const lineups = useMemo(() => new Map([ALL_TABLES, ...live.map(t => t.key)].map(k => [k, tableMatchups(data, k)])), [data, live]);
  const ats = useMemo(() => new Map<string, AtTable | undefined>(live.map(t => [t.key, { key: t.key, bigBlind }])), [live, bigBlind]);
  const models = lineups.get(key) ?? [];
  const at = ats.get(key);
  const options = [...live.map(t => ({ label: t.label, value: t.key, disabled: t.off })), { label: 'All tables', value: ALL_TABLES }];
  const choice = <Segmented label="Table" options={options} value={key} onChange={setWant} />;
  return { key, models, at, choice, main, lineups, ats };
}

export function AtHand({ tl, models, at, children }: { tl: Timeline | null; models: ModelStats[]; at?: AtTable; children: (models: ModelStats[], hand: number | null) => React.ReactNode }) {
  const hand = useReplayHand(tl);
  const shown = useMemo(() => (hand === null ? models : matchupsAt(tl!, models, hand, at)), [tl, models, hand, at]);
  return children(shown, hand);
}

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

export function SyncedProfiles({ tl, models, seated, mini = false, view }: { tl: Timeline | null; models: ModelStats[]; seated?: string[]; mini?: boolean; view: [TableView, React.Dispatch<React.SetStateAction<TableView>>] }) {
  const { shown, pending, hand } = useProfilesAt(tl, models);
  return <div {...syncAttrs(tl, hand)} className="contents"><StatsTable models={shown} seated={seated} pending={pending} mini={mini} view={view} /></div>;
}

const SLIDE_MS = SLIDE.duration * 1000 + 20;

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
