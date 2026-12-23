'use client';

import { Activity, useMemo, useRef } from 'react';
import { ArrowDown } from '@phosphor-icons/react';
import { AboutWideScreen } from '@/components/about/screens';
import Trends from '@/components/trends/Trends';
import Matchups from '@/components/matchups/Matchups';
import MatrixFade from '@/components/matchups/MatrixFade';
import TileFrame, { StatsZoom } from './TileFrame';
import { StatsReplayBar } from '@/components/replay/ReplayBar';
import { pageBy } from '@/components/paging/pageBy';
import { useCurrentScreen } from '@/components/paging/useCurrentScreen';
import { Leader, TableAndLeader } from './Leader';
import { BLOCK, WIDE, WIDE_VARS } from './sizes';
import { SyncedMatchups } from './SyncedMatchups';
import { SyncedProfiles } from './SyncedProfiles';
import { closeTile, useTiles } from '@/components/paging/tileMoves';
import { scrollsIn } from '@/components/paging/tiles';
import { useMatchupsTable } from './useMatchupsTable';
import { useNameWidths } from './useNameWidths';
import { type StatsProps, type StatsView, useStatsView } from './useStatsView';
import { dropEarlyClick, useEscapeCloses, useSmallOutOfSight, useTileMarks, useTilePointer } from './useTileRoom';
import { CONTROL, NEXT_BUTTON, NEXT_STYLE, PILL_MIN } from '@/lib/controls';
import { useGate } from '@/components/paging/screenGate';
import { ALL_TABLES, type LiveTable, matchupField } from '@/lib/stats';
import { END_SCREEN, type Tile } from '@/components/paging/screenOrder';

const ROOM_STYLE = { '--rb': '28px' } as React.CSSProperties;

export function WideStats(props: StatsProps) {
  const room = useRef<HTMLDivElement>(null), stage = useRef<HTMLDivElement>(null);
  const near = useGate(stage, true, 1), seen = useGate(stage, false);
  const view = useStatsView(props, seen, near);
  useNameWidths(room, props.stats, near);
  useTileMarks(room);
  useSmallOutOfSight(seen);
  useTilePointer();
  useEscapeCloses();
  useCurrentScreen(stage);

  return (
    <div
      ref={room}
      className="stats-room relative isolate w-full"
      style={ROOM_STYLE}
      onClick={e => { if (!(e.target as Element).closest('.card-chrome, [data-stats-replay-bar]')) closeTile(); }}
    >
      <div ref={stage} id="stats" data-screen className="relative h-svh snap-start snap-always overflow-clip [overflow-clip-margin:calc(12px*var(--k,1))] lg:[overflow-clip-margin:calc(16px*var(--k,1))]">
        <div className={`${BLOCK} ${WIDE}`} style={WIDE_VARS}>
          <Activity mode={near ? 'visible' : 'hidden'}>
            <StatsZoom>
              <StatsReplayBar tl={view.timeline} />
              <div
                onMouseDownCapture={dropEarlyClick}
                onClickCapture={dropEarlyClick}
                className="relative grid gap-s3 md:h-(--block-h) md:grid-cols-[minmax(0,1fr)_var(--mu-col)] md:grid-rows-[var(--row1)_var(--row2)]"
              >
                <TrendsTile view={view} />
                <ProfilesTile view={view} />
                <MatchupsTile view={view} tables={props.tables} />
              </div>
            </StatsZoom>
            <AboutCue />
          </Activity>
        </div>
      </div>

      <div id={END_SCREEN} data-screen data-end className="snap-start snap-always">
        <AboutWideScreen />
      </div>
    </div>
  );
}

function TrendsTile({ view }: { view: StatsView }) {
  const open = useTiles(s => s.tile === 'race');
  return (
    <TileFrame tile="race" view={view} aside={<Leader tl={view.timeline} models={view.field} />}>
      <Trends mini={!open} bigBlind={view.bigBlind} models={view.field} everyone={view.models} timeline={view.timeline} />
    </TileFrame>
  );
}

function useRedrawOnceGrown(tile: Tile) {
  useTiles(s => scrollsIn(s, tile));
}

function ProfilesTile({ view }: { view: StatsView }) {
  const open = useTiles(s => s.tile === 'stats-table');
  useRedrawOnceGrown('stats-table');
  return (
    <TileFrame tile="stats-table" view={view} aside={<Leader tl={view.timeline} models={view.field} />}>
      <SyncedProfiles view={view} mini={!open} />
    </TileFrame>
  );
}

const glidesBetween = (a: string, b: string) => a !== ALL_TABLES && b !== ALL_TABLES;

function MatchupsTile({ view, tables }: { view: StatsView; tables?: LiveTable[] }) {
  const open = useTiles(s => s.tile === 'pairwise');
  const table = useMatchupsTable(view, tables);
  const { timeline, seated, bigBlind, seatedNames } = view;
  const { models: atMain } = table.lineupOf(table.main);
  const small = useMemo(() => matchupField(atMain, seated), [atMain, seated]);
  return (
    <TileFrame tile="pairwise" view={view} aside={<TableAndLeader tl={timeline} table={table} className="gap-s2 whitespace-nowrap" />}>
      <MatrixFade value={open ? table.picked : table.main} glides={glidesBetween} tile={!open} render={(key, tileFigures) => {
        const { models, at } = table.lineupOf(key);
        return (
          <SyncedMatchups tl={timeline} models={open ? models : small} at={at} table={key}>
            {(shown, leader) => <Matchups models={shown} bigBlind={bigBlind} seats={seatedNames} mini={!open} table={key} leader={leader} tileFigures={tileFigures} />}
          </SyncedMatchups>
        );
      }} />
    </TileFrame>
  );
}

function AboutCue() {
  return (
    <div className="shrink-0 flex justify-center mt-[calc(var(--cue-gap)*var(--k,1)/var(--sz,1))]">
      <button onClick={() => pageBy(1)} data-pill data-about-next className={`${NEXT_BUTTON} ${PILL_MIN} md:[zoom:calc(var(--k,1)/var(--sz,1))]`} style={NEXT_STYLE}>
        About <ArrowDown size={CONTROL.lg.icon} weight="bold" aria-hidden />
      </button>
    </div>
  );
}
