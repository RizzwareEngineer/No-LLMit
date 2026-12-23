import { useMemo, useState } from 'react';
import { ALL_TABLES, type LiveTable, type ModelStats, tableMatchups } from '@/lib/stats';
import { runningTables } from '@/lib/stream';
import { defaultTableOf } from '@/lib/tableSwitches';
import type { AtTable } from '@/lib/timeline';
import type { StatsView } from '@/components/stats/useStatsView';

type Lineup = { models: ModelStats[]; at?: AtTable };
export type MatchupsTable = ReturnType<typeof useMatchupsTable>;

export function useMatchupsTable({ stats, bigBlind }: StatsView, tables: LiveTable[] | undefined) {
  const [want, pick] = useState<string | null>(null);
  const live = useMemo(() => tables ?? [], [tables]);
  const running = runningTables(live);
  const main = defaultTableOf(running.map(t => t.key)) ?? ALL_TABLES;
  const picked = want !== null && (want === ALL_TABLES || running.some(t => t.key === want)) ? want : main;
  const lineups = useMemo(() => new Map<string, Lineup>([
    [ALL_TABLES, { models: tableMatchups(stats, ALL_TABLES) }],
    ...live.map(({ key }): [string, Lineup] => [key, { models: tableMatchups(stats, key), at: { key, bigBlind } }]),
  ]), [stats, live, bigBlind]);
  const lineupOf = (table: string): Lineup => lineups.get(table) ?? { models: [] };
  const options = [...live.map(t => ({ label: t.label, value: t.key, disabled: t.off })), { label: 'All tables', value: ALL_TABLES }];
  return { picked, main, lineupOf, options, pick };
}
