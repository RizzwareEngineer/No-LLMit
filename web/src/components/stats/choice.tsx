'use client';

import { useMemo, useState, useSyncExternalStore } from 'react';
import { Segmented } from '@/components/Section';
import { defaultTableOf } from '@/lib/tableSwitches';
import { ALL_TABLES, StatsResponse, type LiveTable, tableMatchups } from '@/lib/stats';
import { type AtTable } from '@/lib/timeline';

export type StatsProps = { stats: StatsResponse | null; error: string | null; tables?: LiveTable[] };

const onTabShown = (cb: () => void) => { document.addEventListener('visibilitychange', cb); return () => document.removeEventListener('visibilitychange', cb); };
export function useTimelineAsk(want: number | undefined, seen: boolean, near: boolean) {
  const shown = useSyncExternalStore(onTabShown, () => !document.hidden, () => true);
  const [ask, setAsk] = useState<number | undefined>();
  if (want !== undefined && want !== ask && shown && (seen || (ask === undefined && near))) setAsk(want);
  return ask;
}

export function useTableChoice(data: StatsResponse | null, tables: LiveTable[] | undefined) {
  const [want, setWant] = useState<string | null>(null);
  const live = useMemo(() => tables ?? [], [tables]);
  const main = defaultTableOf(live.map(t => t.key)) ?? ALL_TABLES;
  const key = want === ALL_TABLES || live.some(t => t.key === want) ? want! : main;
  const bigBlind = data?.scope.big_blind ?? 10;
  const lineups = useMemo(() => new Map([ALL_TABLES, ...live.map(t => t.key)].map(k => [k, tableMatchups(data, k)])), [data, live]);
  const ats = useMemo(() => new Map<string, AtTable | undefined>(live.map(t => [t.key, { key: t.key, bigBlind }])), [live, bigBlind]);
  const models = lineups.get(key) ?? [];
  const at = ats.get(key);
  const options = [...live.map(t => ({ label: t.label, value: t.key })), { label: 'All tables', value: ALL_TABLES }];
  const choice = <Segmented label="Table" options={options} value={key} onChange={setWant} />;
  return { key, models, at, choice, main, mainAt: ats.get(main), lineups, ats };
}
