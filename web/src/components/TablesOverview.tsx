'use client';

import { SPACE } from '@/lib/spacing';
import { memo, useLayoutEffect, useRef } from 'react';
import Link from 'next/link';
import PokerTable from '@/components/PokerTable';
import Fit from '@/components/Fit';
import DonateButton from '@/components/DonateButton';
import { DonationLines } from '@/components/about/content';
import { TableBigBlind } from '@/lib/amounts';
import type { TableView } from '@/lib/stream';
import { GY, LABEL_H, TABLE_W, type Grid } from '@/lib/tableGrid';
import { TEXT } from '@/lib/tokens';
import { stakesText } from '@/lib/format';


type KeyedTable = TableView & { key: string };

const DOWN = 'var(--loss)';
export const ZOOM_MS = 360;

const stakesOf = (t: TableView) => t.gameState?.stakes ?? { smallBlind: 0, bigBlind: 0 };
export const tableLabel = (t: TableView) => {
  const { smallBlind, bigBlind } = stakesOf(t);
  return `${stakesText(smallBlind, bigBlind)}${t.startingStack && bigBlind ? ` · ${t.startingStack / bigBlind} BB` : ''}`;
};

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

const SmallTable = memo(function SmallTable({ t, width, far = false, named = false }: { t: TableView; width: number; far?: boolean; named?: boolean }) {
  return (
    <TableBigBlind.Provider value={stakesOf(t).bigBlind || null}>
      <div data-small-table inert={!named || undefined} aria-hidden={!named || undefined} className={named ? 'pointer-events-none' : undefined} style={{ width }}>
        <Fit w={TABLE_W}><PokerTable {...smallTable(t)} still surface="small" lod={far ? { k: TABLE_W / width } : null} /></Fit>
      </div>
    </TableBigBlind.Provider>
  );
});

function Cell({ t, tw, th, far, onOpen }: { t: KeyedTable; tw: number; th: number; far: boolean; onOpen: (key: string) => void }) {
  const label = tableLabel(t), name = `Table ${label.replace(' · ', ', ')}`;
  const head = (
    <div className="flex items-center gap-s2 whitespace-nowrap overflow-hidden" style={{ height: LABEL_H - SPACE.s1, marginBottom: SPACE.s1 }}>
      <span className="text-body leading-5 font-bold tabular-nums" style={{ color: TEXT }}>{label}</span>
      {t.notice && <span className="text-body leading-5 font-semibold" style={{ color: DOWN }}>{t.notice.kind === 'closed' ? 'Closed' : 'Paused'}</span>}
    </div>
  );
  if (t.off) return (
    <div role="link" aria-disabled="true" data-overview-cell={t.key} aria-label={name} className="block opacity-40" style={{ width: tw }}>
      {head}
      <div className="relative rounded" style={{ width: tw, height: th }}>
        <SmallTable t={t} width={tw} far={far} named />
      </div>
    </div>
  );
  return (
    <Link
      href="/"
      prefetch={false}
      data-overview-cell={t.key}
      aria-label={name}
      onClick={e => { if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); onOpen(t.key); } }}
      className="group block rounded outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[rgb(31,111,196)]"
      style={{ width: tw }}
    >
      {head}
      <div className="relative rounded transition-[transform,box-shadow] duration-150 ease-out group-hover:-translate-y-0.5 group-hover:shadow-[0_0_0_2px_rgba(31,111,196,0.6),0_8px_20px_rgba(15,15,15,0.14)] group-focus-visible:-translate-y-0.5 group-focus-visible:shadow-[0_0_0_2px_rgba(31,111,196,0.6),0_8px_20px_rgba(15,15,15,0.14)]" style={{ width: tw, height: th }}>
        <SmallTable t={t} width={tw} far={far} named />
      </div>
    </Link>
  );
}

function GreyedHint({ onHeight }: { onHeight: (h: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const e = box.current!, read = () => onHeight(e.offsetHeight);
    read();
    const ro = new ResizeObserver(read);
    ro.observe(e);
    return () => { ro.disconnect(); onHeight(0); };
  }, [onHeight]);
  return (
    <div ref={box} className="flex items-center gap-s6 max-w-full text-small leading-normal" style={{ paddingTop: GY }}>
      <div className="flex flex-col min-w-0"><DonationLines /></div>
      <DonateButton />
    </div>
  );
}

export default function TablesOverview({ tables, grid, nearW, onOpen, onHint }: { tables: KeyedTable[]; grid: Grid; nearW: number; onOpen: (key: string) => void; onHint: (h: number) => void }) {
  const byKey = new Map(tables.map(t => [t.key, t]));
  const { cols, tw, th, gx, rows } = grid;
  const far = tw < nearW;
  return (
    <div data-overview className="absolute inset-0 flex flex-col items-center justify-center">
      {tw > 0 && (
        <div className="flex flex-col items-center" style={{ width: cols * tw + (cols - 1) * gx, rowGap: GY }}>
          {rows.map((row, r) => (
            <div key={r} className="flex justify-center" style={{ columnGap: gx }}>
              {row.map(k => {
                const t = byKey.get(k)!;
                return <Cell key={t.key} t={t} tw={tw} th={th} far={far} onOpen={onOpen} />;
              })}
            </div>
          ))}
        </div>
      )}
      {tables.some(t => t.off) && <GreyedHint onHeight={onHint} />}
    </div>
  );
}
