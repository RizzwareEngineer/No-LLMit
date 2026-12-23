import { useMemo, useRef } from 'react';
import { StatusLine, TitleRow } from '@/components/live/DeskHead';
import { DeskReasoning, PhoneReasoning } from '@/components/live/Reasoning';
import type { Status, Usage } from '@/components/live/status';
import { useWindowFit } from '@/components/live/windowFit';
import { useMoves } from '@/components/overview/useMoves';
import { type Place, useRoom } from '@/components/overview/useRoom';
import { useSteps } from '@/components/overview/useSteps';
import type { Overview } from '@/components/overview/useWay';
import { SeatNameScope } from '@/components/FitName';
import PokerTable from '@/components/PokerTable';
import StatsButton from '@/components/StatsButton';
import TablesOverview from '@/components/TablesOverview';
import UsageIndicator from '@/components/UsageIndicator';
import WinningsPanel from '@/components/WinningsPanel';
import type { useGameState } from '@/hooks/useGameState';
import type { useLayout } from '@/lib/layout';
import { type Way, hasOverview, onlyOverview, overviewSeen, reopens, zoomOf } from '@/lib/overviewMachine';
import { pageBy } from '@/components/paging/pageBy';
import { unitBoxAttr } from '@/lib/stageUnit';
import type { TableView } from '@/lib/stream';
import { tableProps } from '@/lib/tableProps';
import { pushFocus } from '@/lib/tableSwitches';

type Game = ReturnType<typeof useGameState> & { table: TableView };
type Props = { layout: ReturnType<typeof useLayout>; game: Game; overview: Overview; status: Status; usage: Usage };
const NO_ROWS: string[][] = [];

const morphs = (way: Way, place: Place | null) => !!place && !!zoomOf(way) && place.grid.tw > 0 && place.grid.tw < place.room.tableWidth;

function TableAndPanels({ layout, game: { table, stats, epoch }, overview, usage, morph }: Omit<Props, 'status'> & { morph: boolean }) {
  const { way, stageKey, tableKey } = overview;
  const drawn = useMemo(() => tableProps(table), [table]);
  const seatStats = useMemo(() => (stats ? Object.fromEntries(stats.models.map(m => [m.name, m])) : undefined), [stats]);
  return (
    <div id="table" className="flex flex-col md:flex-row gap-s3 items-stretch relative max-md:contents">
      <SeatNameScope.Provider value="live">
        <PokerTable {...drawn} stats={seatStats} still={onlyOverview(way)} lod={morph ? 'morph' : undefined} view={hasOverview(way) ? stageKey : undefined} epoch={epoch} />
        <div id="phone-stats" className="flex flex-col w-full md:w-[240px] md:[contain:size] shrink-0 max-md:order-1 max-md:snap-start max-md:snap-always max-md:pt-[calc(var(--top-h)+var(--spacing-s3))]">
          <div className="flex-1 flex flex-col min-h-0"><WinningsPanel players={drawn.players} /></div>
          {layout !== 'phone' && <div className="mt-s3 shrink-0 max-md:hidden"><UsageIndicator {...usage} tableKey={tableKey} /></div>}
        </div>
      </SeatNameScope.Provider>
    </div>
  );
}

export default function LiveScreen({ layout, game, overview, status, usage }: Props) {
  const { table, tables } = game, { way } = overview, desk = layout !== 'phone', phone = layout !== 'desk';
  const stage = useRef<HTMLDivElement>(null), overlay = useRef<HTMLDivElement>(null);
  const { place, setHintHeight } = useRoom(stage, way, tables), rows = place?.grid.rows ?? NO_ROWS;
  const steps = useSteps(overview, tables, rows);
  useMoves(overview, rows, stage, overlay);
  useWindowFit(stage);
  const reopen = (e: React.MouseEvent) => {
    const key = reopens(way);
    if (!key || e.button !== 0 || !e.detail) return;
    e.preventDefault();
    e.stopPropagation();
    pushFocus(key);
  };
  return (
    <section data-screen aria-label="Live table" suppressHydrationWarning className="relative w-full min-h-svh snap-start snap-always max-md:snap-normal md:overflow-clip md:[overflow-clip-margin:var(--spacing-s3)] lg:[overflow-clip-margin:var(--spacing-s4)] max-md:overflow-x-clip flex flex-col items-center-safe justify-center-safe max-md:justify-start pt-s3 max-md:pt-[calc(var(--spacing-s12)+env(safe-area-inset-top))] pb-[calc(var(--spacing-s3)+var(--bar-h))]">
      {desk && <TitleRow steps={steps} />}
      {desk && <StatusLine usage={usage} status={status} table={table} tables={tables} way={way} />}
      <div {...{ [unitBoxAttr('stage')]: '' }} className="mt-s3 max-md:mt-0 flex md:grid md:place-items-center-safe items-center-safe justify-center-safe w-full md:w-auto md:[&>*]:[grid-area:1/1]" suppressHydrationWarning>
        <div ref={stage} onClickCapture={reopen} className="stage-zoom flex flex-col w-full md:w-auto" data-hidden={onlyOverview(way) ? '' : undefined} suppressHydrationWarning>
          <TableAndPanels layout={layout} game={game} overview={overview} usage={usage} morph={morphs(way, place)} />
          {desk && <DeskReasoning table={table} overview={overview} noHand={status.noHand} />}
          {phone && <PhoneReasoning table={table} />}
        </div>
      </div>
      {hasOverview(way) && way.ready && place && <TablesOverview ref={overlay} tables={tables} place={place} seen={overviewSeen(way)} onHint={setHintHeight} />}
      {desk && <StatsButton onClick={() => pageBy(1)} className="mt-s3 max-md:hidden" data-stats-button />}
    </section>
  );
}
