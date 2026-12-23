'use client';

import { useCallback, useMemo, useState, useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { GameStream, GameState, TableNoticePayload } from '@/lib/api';
import { StatsResponse } from '@/lib/stats';
import { DEFAULT_TABLE } from '@/lib/tableSwitches';
import { ButtonDetermination, Clock, DisplayState, EMPTY_TABLE, TableView, Tables, applyStats, applyTables, arrive, tableFor } from '@/lib/stream';
import { keyedTables } from '@/lib/tables';

const OFFLINE_AFTER_MS = 4000;

type Connection = 'connecting' | 'open' | 'down';

interface UseGameStateReturn {
  gameState: GameState | null;
  dealAt: number | null;
  connection: Connection;
  gaveUp: boolean;
  tableNotice: TableNoticePayload | null;
  displayState: DisplayState | null;
  clock: Clock | null;
  buttonDetermination: ButtonDetermination | null;
  stats: StatsResponse | null;
  tables: (TableView & { key: string })[];
  epoch: number;
  retry: () => void;
}

export function useGameState(focus: string | null = null): UseGameStateReturn {
  const [tables, setTables] = useState<Tables>({});
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [connection, setConnection] = useState<Connection>('connecting');
  const [gaveUp, setGaveUp] = useState(false);
  const [epoch, setEpoch] = useState(0);
  const streamRef = useRef<GameStream | null>(null);

  const all = useMemo(() => keyedTables(tables), [tables]);
  const table = tableFor(all, focus, DEFAULT_TABLE) ?? EMPTY_TABLE;

  const { clock } = table;

  useEffect(() => {
    const stream = new GameStream();
    streamRef.current = stream;
    let offlineTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => setConnection('down'), OFFLINE_AFTER_MS);
    let latest: Tables = {};
    arrive(latest);
    let frame = 0, moved = false, away = false, caughtUp = 0;
    const statsQueue: StatsResponse[] = [];
    const flush = () => {
      frame = 0;
      const bump = caughtUp + (away && moved ? 1 : 0);
      away = false;
      if (moved) setTables(latest);
      moved = false;
      if (bump) setEpoch(e => e + bump);
      caughtUp = 0;
      if (statsQueue.length) { const q = statsQueue.splice(0); setStats(s => q.reduce<StatsResponse | null>(applyStats, s)); }
    };
    const later = () => {
      if (document.hidden) { away = true; return; }
      if (!frame) frame = requestAnimationFrame(flush);
    };
    const back = () => { if (!document.hidden && away) { cancelAnimationFrame(frame); flushSync(flush); } };
    document.addEventListener('visibilitychange', back);
    stream.onMessage = (m, at, first) => {
      if (m.stats) statsQueue.push(m.stats as StatsResponse);
      if (m.all || Object.keys(m.tables ?? {}).length) {
        latest = applyTables(latest, m, at);
        arrive(latest);
        moved = true;
        if (first) caughtUp++;
      }
      later();
    };
    stream.onStatus = (status) => {
      setGaveUp(status === 'gave_up');
      if (status === 'open' || status === 'gave_up') {
        if (offlineTimer) clearTimeout(offlineTimer);
        offlineTimer = null;
        setConnection(status === 'open' ? 'open' : 'down');
      } else if (!offlineTimer) {
        offlineTimer = setTimeout(() => setConnection('down'), OFFLINE_AFTER_MS);
      }
    };
    stream.connect().catch(() => {});
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', back);
      stream.disconnect();
      streamRef.current = null;
      if (offlineTimer) clearTimeout(offlineTimer);
    };
  }, []);

  const retry = useCallback(() => streamRef.current?.retry(), []);
  return useMemo(() => ({
    gameState: table.gameState,
    dealAt: table.dealAt,
    connection,
    gaveUp,
    tableNotice: table.notice,
    displayState: table.display,
    clock,
    buttonDetermination: table.buttonDetermination,
    stats,
    tables: all,
    epoch,
    retry,
  }), [table, clock, connection, gaveUp, stats, all, epoch, retry]);
}
