'use client';

import { useRef } from 'react';
import { AboutPhoneScreen } from '@/components/about/screens';
import Trends from '@/components/trends/Trends';
import PhoneMatchups from '@/components/matchups/PhoneMatchups';
import { StatsReplayBar } from '@/components/replay/ReplayBar';
import { PhoneScreens } from './PhoneScreens';
import { StatsMessage } from './messages';
import { usePhoneScreen } from '@/components/paging/usePhoneScreen';
import { Leader, TableAndLeader } from './Leader';
import { ASIDE } from './sizes';
import { SyncedMatchups } from './SyncedMatchups';
import { SyncedProfiles } from './SyncedProfiles';
import { type MatchupsTable, useMatchupsTable } from './useMatchupsTable';
import { useRightFade } from './useRightFade';
import { type StatsProps, type StatsView, useStatsView } from './useStatsView';
import { CARD, HEADER, TITLE } from '@/components/ui';
import { useGate } from '@/components/paging/screenGate';
import { TILES, type Tile } from '@/components/paging/screenOrder';

const LAZY = '[content-visibility:auto] [contain-intrinsic-size:auto_100svh]';
const LAZY_BODY = '[content-visibility:auto] [contain-intrinsic-size:auto_0px]';
const matrixRoom = (rows: number) => `min(100cqw - 36px, clamp(${26 * rows}px, max(100svh, var(--win-min, 0px)) - var(--top-h) - 8px - var(--bar-h, 0px) - 8px - 32px - 104px - 28px - 116px, ${40 * rows}px))`;

export function PhoneStats(props: StatsProps) {
  const room = useRef<HTMLDivElement>(null);
  const view = useStatsView(props, useGate(room, false), true);
  const table = useMatchupsTable(view, props.tables);
  const cards: Record<Tile, React.ReactNode> = { race: <TrendsCard view={view} />, 'stats-table': <ProfilesCard view={view} />, pairwise: <MatchupsCard view={view} table={table} /> };
  usePhoneScreen(room);
  useRightFade(room, props.stats, table.picked);
  return (
    <div ref={room} className="stats-room relative w-full" style={{ '--card-m-phone': matrixRoom(Math.max(1, view.muField.length)) } as React.CSSProperties}>
      <PhoneScreens>{tile => cards[tile]}</PhoneScreens>
      <AboutPhoneScreen className={LAZY} />
    </div>
  );
}

function TrendsCard({ view }: { view: StatsView }) {
  return (
    <PhoneCard id="race-panel" title={TILES.race} view={view} aside={<Leader tl={view.timeline} models={view.field} />}>
      <Trends compact bigBlind={view.bigBlind} models={view.field} everyone={view.models} timeline={view.timeline} />
    </PhoneCard>
  );
}

function ProfilesCard({ view }: { view: StatsView }) {
  return (
    <PhoneCard id="stats-panel" title={TILES['stats-table']} view={view} aside={<Leader tl={view.timeline} models={view.field} />}>
      <SyncedProfiles view={view} />
    </PhoneCard>
  );
}

function MatchupsCard({ view, table }: { view: StatsView; table: MatchupsTable }) {
  const { timeline, bigBlind, seatedNames } = view;
  return (
    <PhoneCard id="pairwise-card" title={TILES.pairwise} view={view} aside={<TableAndLeader tl={timeline} table={table} className="flex-wrap gap-x-s2 gap-y-s1" />} className="[&_.panel-scroll]:[container-type:inline-size]">
      <SyncedMatchups tl={timeline} {...table.lineupOf(table.picked)} table={table.picked}>
        {(shown, leader) => <PhoneMatchups key={table.picked} models={shown} bigBlind={bigBlind} seats={seatedNames} leader={leader} />}
      </SyncedMatchups>
    </PhoneCard>
  );
}

function PhoneCard({ id, title, view, aside, className = '', children }: { id: string; title: string; view: StatsView; aside: React.ReactNode; className?: string; children: React.ReactNode }) {
  const ready = !!view.stats;
  return (
    <>
      <StatsReplayBar tl={view.timeline} phone />
      <div id={id} aria-labelledby={`${id}-title`} className="flex-1 min-h-0 flex flex-col">
        <div className={`${CARD} relative flex-1 ${ready || view.error ? '' : '[&>*]:invisible'} ${className}`}>
          <div className={HEADER}>
            <h2 id={`${id}-title`} className={`${TITLE} text-ink`}>{title}</h2>
            {ready && <div className={ASIDE}>{aside}</div>}
          </div>
          <div className={`panel-scroll flex-1 min-h-0 min-w-0 flex flex-col [&>*]:shrink-0 overflow-auto ${LAZY_BODY}`}>{ready ? children : <StatsMessage error={view.error} />}</div>
        </div>
      </div>
    </>
  );
}
