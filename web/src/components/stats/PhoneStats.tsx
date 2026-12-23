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
import { useMatchupsTable } from './useMatchupsTable';
import { useRightFade } from './useRightFade';
import { type StatsProps, type StatsView, useStatsView } from './useStatsView';
import { CARD, HEADER, TITLE } from '@/components/ui';
import { useGate } from '@/components/paging/screenGate';
import { TILE_ID } from '@/components/paging/tileMoves';
import { TILES, type Tile } from '@/components/paging/screenOrder';

const LAZY = '[content-visibility:auto] [contain-intrinsic-size:auto_100svh]';
const LAZY_BODY = '[content-visibility:auto] [contain-intrinsic-size:auto_0px]';
const matrixRoom = (rows: number) => `min(100cqw - 36px, clamp(${26 * rows}px, max(100svh, var(--win-min, 0px)) - var(--top-h) - 8px - var(--bar-h, 0px) - 8px - 32px - 104px - 28px - 116px, ${40 * rows}px))`;

export function PhoneStats(props: StatsProps) {
  const room = useRef<HTMLDivElement>(null);
  const view = useStatsView(props, useGate(room, false), true), { timeline, models, field, bigBlind } = view;
  const table = useMatchupsTable(view, props.tables), best = <Leader tl={timeline} models={field} />;
  usePhoneScreen(room);
  useRightFade(room, props.stats, table.picked);
  const cards: Record<Tile, React.ReactNode> = {
    race: <PhoneCard tile="race" view={view} aside={best}><Trends compact bigBlind={bigBlind} models={field} everyone={models} timeline={timeline} /></PhoneCard>,
    'stats-table': <PhoneCard tile="stats-table" view={view} aside={best}><SyncedProfiles view={view} /></PhoneCard>,
    pairwise: (
      <PhoneCard tile="pairwise" view={view} aside={<TableAndLeader tl={timeline} table={table} className="flex-wrap gap-x-s2 gap-y-s1" />} className="[&_.panel-scroll]:[container-type:inline-size]">
        <SyncedMatchups tl={timeline} {...table.lineupOf(table.picked)} table={table.picked}>
          {(shown, leader) => <PhoneMatchups key={table.picked} models={shown} bigBlind={bigBlind} seats={view.seatedNames} leader={leader} />}
        </SyncedMatchups>
      </PhoneCard>
    ),
  };
  return (
    <div ref={room} className="stats-room relative w-full" style={{ '--card-m-phone': matrixRoom(Math.max(1, view.muField.length)) } as React.CSSProperties}>
      <PhoneScreens>{tile => cards[tile]}</PhoneScreens>
      <AboutPhoneScreen className={LAZY} />
    </div>
  );
}

function PhoneCard({ tile, view, aside, className = '', children }: { tile: Tile; view: StatsView; aside: React.ReactNode; className?: string; children: React.ReactNode }) {
  const ready = !!view.stats, id = TILE_ID[tile];
  return (
    <>
      <StatsReplayBar tl={view.timeline} phone />
      <div id={id} aria-labelledby={`${id}-title`} className="flex-1 min-h-0 flex flex-col">
        <div className={`${CARD} relative flex-1 ${ready || view.error ? '' : '[&>*]:invisible'} ${className}`}>
          <div className={HEADER}>
            <h2 id={`${id}-title`} className={`${TITLE} text-ink`}>{TILES[tile]}</h2>
            {ready && <div className={ASIDE}>{aside}</div>}
          </div>
          <div className={`panel-scroll flex-1 min-h-0 min-w-0 flex flex-col [&>*]:shrink-0 overflow-auto ${LAZY_BODY}`}>{ready ? children : <StatsMessage error={view.error} />}</div>
        </div>
      </div>
    </>
  );
}
