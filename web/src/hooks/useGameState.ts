'use client';

import { useState, useEffect, useRef } from 'react';
import { GameStream, GameState, TableNoticePayload } from '@/lib/api';
import { StatsResponse } from '@/lib/stats';
import { DEFAULT_TABLE } from '@/lib/tableSwitches';
import { ButtonDetermination, Clock, DisplayState, EMPTY_TABLE, TableView, Tables, applyMessage, applyStats, arrive, tableFor } from '@/lib/stream';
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

  const all = keyedTables(tables);
  const table = tableFor(all, focus, DEFAULT_TABLE) ?? EMPTY_TABLE;

  const { clock } = table;

  useEffect(() => {
    const stream = new GameStream();
    streamRef.current = stream;
    let offlineTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => setConnection('down'), OFFLINE_AFTER_MS);
    let latest: Tables = {};
    arrive(latest);
    stream.onMessage = (m, at) => {
      if (m.type === 'stats') setStats(s => applyStats(s, m.payload as StatsResponse));
      else {
        latest = applyMessage(latest, m, at);
        arrive(latest);
        setTables(latest);
        if (m.type === 'snapshot') setEpoch(e => e + 1);
      }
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
      stream.disconnect();
      streamRef.current = null;
      if (offlineTimer) clearTimeout(offlineTimer);
    };
  }, []);

  return {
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
    retry: () => streamRef.current?.retry(),
  };
}
