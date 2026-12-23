"use client";

import { useLayoutEffect, useMemo } from "react";
import { MotionConfig } from "motion/react";
import { LiveCtx, useLiveValue } from "@/components/about/live";
import Bars from "@/components/live/Bars";
import ConnectionNotice from "@/components/live/ConnectionNotice";
import { sameList, useKept } from "@/components/live/kept";
import LiveScreen from "@/components/live/LiveScreen";
import ModelSheet from "@/components/live/ModelSheet";
import { stakesOf, statsTablesOf, statusOf } from "@/components/live/status";
import { BEFORE_PAINT } from "@/components/live/windowFit";
import { useWay } from "@/components/overview/useWay";
import { useSoundUnlock } from "@/components/SoundToggle";
import StatsSections from "@/components/StatsScreens";
import { useUsage } from "@/components/UsageIndicator";
import { useGameState } from "@/hooks/useGameState";
import { TableBigBlind } from "@/lib/amounts";
import { EARLY_STREAM } from "@/lib/api";
import { useLayout } from "@/lib/layout";
import { EMPTY_TABLE, tableFor } from "@/lib/stream";
import { DEFAULT_TABLE, OVERVIEW_FIRST } from "@/lib/tableSwitches";
import { usePagedInput } from "@/lib/usePagedInput";

function useShownFromFirstTable(known: boolean) {
  useLayoutEffect(() => { if (known) document.documentElement.removeAttribute('data-overview'); }, [known]);
}

export default function Home() {
  const layout = useLayout(), stream = useGameState(), { tables, connection, stats, retry } = stream;
  const overview = useWay(tables, layout === 'desk');
  const table = tableFor(tables, overview.stageKey, DEFAULT_TABLE) ?? EMPTY_TABLE;
  const game = useMemo(() => ({ ...stream, table }), [stream, table]);
  const usage = useUsage(connection !== 'connecting'), status = statusOf(connection, table, usage);
  const gaveUp = connection === 'gave_up', error = !stats && gaveUp ? "can't reach the game server" : null;
  const statsTables = useKept(statsTablesOf(tables), sameList);
  const live = useLiveValue(game, overview.tableKey);
  useShownFromFirstTable(tables.length > 0 || gaveUp);
  useSoundUnlock();
  usePagedInput();
  return (
    <MotionConfig reducedMotion="user">
      <div data-page className="page-x" style={{ ['--bar-h' as string]: status.lost ? 'calc(40px + var(--tab-h))' : 'var(--tab-h)' }}>
        <script dangerouslySetInnerHTML={{ __html: EARLY_STREAM }} />
        <script dangerouslySetInnerHTML={{ __html: OVERVIEW_FIRST }} />
        <TableBigBlind.Provider value={stakesOf(table).bigBlind || null}>
          <main className="flex flex-col items-center-safe">
            <h1 className="sr-only md:hidden">No-LLMit</h1>
            <LiveScreen layout={layout} game={game} overview={overview} status={status} usage={usage} />
            <script dangerouslySetInnerHTML={{ __html: BEFORE_PAINT }} />
            <LiveCtx.Provider value={live}>
              <StatsSections stats={stats} error={error} tables={statsTables} />
            </LiveCtx.Provider>
            <script dangerouslySetInnerHTML={{ __html: BEFORE_PAINT }} />
          </main>
        </TableBigBlind.Provider>
        <Bars layout={layout} status={status} table={table} tables={tables} sliding={overview.way.move?.phase === 'push'} />
        <ModelSheet stats={stats} error={error} />
        {status.lost && <ConnectionNotice gaveUp={gaveUp} retry={retry} />}
      </div>
    </MotionConfig>
  );
}
