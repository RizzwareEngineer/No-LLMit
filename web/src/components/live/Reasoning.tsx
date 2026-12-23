import { useState } from 'react';
import type { Overview } from '@/components/overview/useWay';
import ReasoningPanel, { Caption } from '@/components/table/ReasoningPanel';
import { hasOverview } from '@/components/overview/overviewMachine';
import type { TableView } from '@/lib/stream';
import { type ViewReason, reasonWholeOf, viewReasonOf } from '@/components/table/reasoning';

const turnKeyOf = ({ gameState, display }: TableView) => (display ? `${gameState?.handNumber ?? 0}:${display.turn}` : '');

function useWrittenOut({ way, stageKey }: Overview, reasonKey: string) {
  const on = hasOverview(way);
  const [seen, setSeen] = useState<ViewReason>({ key: stageKey, reason: null });
  const next = viewReasonOf(seen, on, stageKey, !!way.move, reasonKey);
  if (next !== seen) setSeen(next);
  return reasonWholeOf(next, on, stageKey, reasonKey);
}

export function DeskReasoning({ table, overview, noHand }: { table: TableView; overview: Overview; noHand: boolean }) {
  const { gameState, display, clock } = table, turnKey = turnKeyOf(table), empty = !gameState?.players.length;
  const whole = useWrittenOut(overview, display?.reason ? `${turnKey}|${display.reason}` : '');
  return (
    <div data-reasoning className={`mt-s3 w-full max-md:hidden ${noHand ? 'invisible' : ''}`} suppressHydrationWarning>
      <ReasoningPanel displayState={display} clock={clock} blank={empty || noHand} street={empty ? undefined : gameState.street} turnKey={turnKey} whole={whole} pace={gameState?.pace} />
    </div>
  );
}

export function PhoneReasoning({ table }: { table: TableView }) {
  const { gameState, display } = table;
  return (
    <div className="md:hidden mt-s2 w-full" style={{ marginBottom: 'calc(var(--phone-slack, 0px) / 2 + var(--spacing-s2))' }}>
      <Caption displayState={display} blank={!gameState?.players.length} turnKey={turnKeyOf(table)} pace={gameState?.pace} />
    </div>
  );
}
