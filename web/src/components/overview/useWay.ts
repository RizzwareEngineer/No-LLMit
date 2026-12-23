import { useEffect, useLayoutEffect, useMemo, useReducer, useState } from 'react';
import { NO_OVERVIEW, hasOverview, tableOnStage, targetOf, wayAfter } from '@/lib/overviewMachine';
import { runningTables } from '@/lib/stream';
import { clearFocus, defaultTableOf, useFocusParam, useTablesOverview } from '@/lib/tableSwitches';
import type { KeyedTable } from '@/lib/tables';

function useLastKey(key: string | null) {
  const [last, setLast] = useState(key);
  if (key && key !== last) setLast(key);
  return key ?? last;
}

export function useWay(tables: KeyedTable[], desk: boolean) {
  const param = useFocusParam(), wantsOverview = useTablesOverview();
  const running = useMemo(() => runningTables(tables).map(t => t.key), [tables]);
  const first = defaultTableOf(running), target = targetOf(param, running) ?? (wantsOverview ? null : first);
  const wanted = desk && tables.length > 1, landing = !param && !wantsOverview;
  const wish = useMemo(() => ({ kind: 'wish' as const, on: wanted, target, landing }), [wanted, target, landing]);
  const [held, change] = useReducer(wayAfter, NO_OVERVIEW), begins = wanted !== hasOverview(held);
  if (begins) change(wish);
  const way = begins ? wayAfter(held, wish) : held;
  useLayoutEffect(() => change(wish), [way, wish]);
  const on = hasOverview(way), stageKey = useLastKey(on ? tableOnStage(way) : param);
  useEffect(() => {
    if (on && param && running.length && !running.includes(param)) clearFocus();
  }, [on, param, running]);
  return { way, change, target, stageKey, tableKey: stageKey ?? first };
}
export type Overview = ReturnType<typeof useWay>;
