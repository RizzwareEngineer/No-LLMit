'use client';

import { memo } from 'react';
import PokerTable from '@/components/PokerTable';
import Fit from '@/components/Fit';
import { TableBigBlind } from '@/lib/amounts';
import { MUTED, TEXT } from '@/lib/stats';
import type { TableView } from '@/lib/stream';
import { shellTables } from '@/lib/shells';
import { parseShells, useShellsKey } from '@/lib/tableSwitches';
import { GX, GY, LABEL_H, TABLE_W, gridOf } from '@/lib/tableGrid';


type KeyedTable = TableView & { key: string };

const DOWN = 'rgb(200, 50, 50)';
export const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
export const ZOOM_MS = 360;

const stakesOf = (t: TableView) => t.gameState?.stakes ?? { smallBlind: 0, bigBlind: 0 };
export const stakesLabel = (t: TableView) => { const { smallBlind, bigBlind } = stakesOf(t); return `${smallBlind}/${bigBlind}`; };
export const tableLabel = (t: TableView) => {
  const { smallBlind, bigBlind } = stakesOf(t);
  return `${smallBlind}/${bigBlind}${t.startingStack && bigBlind ? ` · ${t.startingStack / bigBlind} bb` : ''}`;
};

export function gridFor(n: number, w: number, h: number) {
  return gridOf(Array.from({ length: n }, (_, i) => `x${i}`), w, h);
}

function smallTable(t: TableView) {
  const g = t.gameState, d = t.display, complete = g?.street === 'complete';
  const winnersByIdx: Record<number, { amount: number; handDesc: string }> = {};
  if (complete) for (const w of g?.winners ?? []) {
    const e = (winnersByIdx[w.playerIdx] ??= { amount: 0, handDesc: w.handDesc || w.handType });
    e.amount += w.amount;
  }
  const onClock = d?.phase === 'thinking' || d?.phase === 'reasoning';
  return {
    players: g?.players ?? [], currentPlayerIdx: d?.playerIdx ?? g?.currentPlayerIdx ?? -1, communityCards: g?.communityCards ?? [],
    pot: g?.pot ?? 0, winnersByIdx, nextDealAt: complete ? t.dealAt : null, thinkingPlayerIdx: onClock ? d.playerIdx : undefined,
    buttonDetermination: t.buttonDetermination, notice: t.notice, street: g?.street ?? 'preflop', handNumber: g?.handNumber ?? 0,
    display: d, clock: onClock ? t.clock : null,
  };
}

const SmallTable = memo(function SmallTable({ t, width, far = false, farther = false, named = false }: { t: TableView; width: number; far?: boolean; farther?: boolean; named?: boolean }) {
  return (
    <TableBigBlind.Provider value={stakesOf(t).bigBlind || null}>
      <div data-small-table inert={!named || undefined} aria-hidden={!named || undefined} className={named ? 'pointer-events-none' : undefined} style={{ width }}>
        <Fit w={TABLE_W}><PokerTable {...smallTable(t)} still surface="small" lod={far ? { k: TABLE_W / width, farther } : null} /></Fit>
      </div>
    </TableBigBlind.Provider>
  );
});

function Cell({ t, tw, th, far, farther = false, onOpen }: { t: KeyedTable; tw: number; th: number; far: boolean; farther?: boolean; onOpen: (key: string) => void }) {
  const label = tableLabel(t);
  return (
    <a
      href={`?tables=1&t=${t.key}`}
      data-overview-item
      data-overview-cell={t.key}
      aria-label={`Table ${label.replace(' · ', ', ')}`}
      onClick={e => { if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); onOpen(t.key); } }}
      className="group block rounded outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[rgb(31,111,196)]"
      style={{ width: tw }}
    >
      <div data-cell-label className="flex items-center gap-2 whitespace-nowrap overflow-hidden" style={{ height: LABEL_H - 4, marginBottom: 4 }}>
        <span className="text-body leading-5 font-bold tabular-nums" style={{ color: TEXT }}>{label}</span>
        {t.notice && <span className="text-body leading-5 font-medium" style={{ color: DOWN }}>{t.notice.kind === 'closed' ? 'Closed' : 'Paused'}</span>}
      </div>
      <div data-cell-table className="relative rounded transition-[transform,box-shadow] duration-150 ease-out group-hover:-translate-y-0.5 group-hover:shadow-[0_0_0_2px_rgba(31,111,196,0.6),0_8px_20px_rgba(15,15,15,0.14)] group-focus-visible:-translate-y-0.5 group-focus-visible:shadow-[0_0_0_2px_rgba(31,111,196,0.6),0_8px_20px_rgba(15,15,15,0.14)]" style={{ width: tw, height: th }}>
        <SmallTable t={t} width={tw} far={far} farther={farther} named />
      </div>
    </a>
  );
}

function ShellCell({ t, tw, th, far, farther = false }: { t: KeyedTable; tw: number; th: number; far: boolean; farther?: boolean }) {
  const label = tableLabel(t);
  return (
    <div data-overview-shell={t.key} aria-label={`Mock table ${label.replace(' · ', ', ')}, not live`} className="block cursor-default" style={{ width: tw }}>
      <div data-cell-label className="flex items-center gap-2 whitespace-nowrap overflow-hidden" style={{ height: LABEL_H - 4, marginBottom: 4 }}>
        <span className="text-body leading-5 font-bold tabular-nums" style={{ color: TEXT }}>{label}</span>
        <span data-mock-tag className="rounded px-1 text-fine leading-4 font-bold uppercase tracking-wider" style={{ color: MUTED, boxShadow: 'inset 0 0 0 1px rgba(55, 53, 47, 0.25)' }}>mock</span>
      </div>
      <div data-cell-table className="relative rounded" style={{ width: tw, height: th }}>
        <SmallTable t={t} width={tw} far={far} farther={farther} />
      </div>
    </div>
  );
}

export const READABLE_W = 300;

export default function TablesOverview({ tables, w, h, nearW, k = 1, onOpen }: { tables: KeyedTable[]; w: number; h: number; nearW: number; k?: number; onOpen: (key: string) => void }) {
  const shells = parseShells(useShellsKey());
  const all: (KeyedTable & { shell?: true })[] = shells ? [...tables, ...shellTables(tables.map(t => t.key), shells.n - tables.length)] : tables;
  const byKey = new Map(all.map(t => [t.key, t]));
  const { cols, tw, th, cellW, rows, byStake } = gridOf(all.map(t => t.key), w, h);
  const layout = shells ? shells.layout ?? (tw * k >= READABLE_W ? 'a' : 'c') : undefined, farther = layout === 'c' && tw * k < READABLE_W;
  const far = tw < nearW;
  return (
    <div data-overview data-overview-layout={layout} data-overview-auto={shells && !shells.layout ? '' : undefined} data-overview-rows={byStake ? 'stakes' : 'grid'} className="absolute inset-0 flex items-center justify-center">
      {tw > 0 && (
        <div data-overview-grid className="flex flex-col items-center" style={{ width: cols * cellW + (cols - 1) * GX, rowGap: GY }}>
          {rows.map((row, r) => (
            <div key={r} data-overview-row={r} className="flex justify-center" style={{ columnGap: GX }}>
              {row.map(k => {
                const t = byKey.get(k)!;
                return t.shell ? <ShellCell key={t.key} t={t} tw={tw} th={th} far={far} farther={farther} /> : <Cell key={t.key} t={t} tw={tw} th={th} far={far} farther={farther} onOpen={onOpen} />;
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
