'use client';

import { SPACE } from '@/lib/spacing';
import { memo, useLayoutEffect, useRef } from 'react';
import Link from 'next/link';
import PokerTable from '@/components/PokerTable';
import DonateButton from '@/components/DonateButton';
import { DonationLines } from '@/components/about/content';
import { TableBigBlind } from '@/lib/amounts';
import type { Place } from '@/components/overview/useRoom';
import { TABLE_H, TABLE_W } from '@/lib/sizes';
import type { TableView } from '@/lib/stream';
import { GY, LABEL_H, tableLabel } from '@/lib/tableGrid';
import { tableProps } from '@/lib/tableProps';
import type { KeyedTable } from '@/lib/tables';
import { pushFocus } from '@/lib/tableSwitches';
import { LOSS, TEXT } from '@/lib/tokens';

const SmallTable = memo(function SmallTable({ t, width, far }: { t: TableView; width: number; far: boolean }) {
  const scale = width / TABLE_W;
  return (
    <TableBigBlind.Provider value={t.gameState?.stakes.bigBlind || null}>
      <div data-small-table className="pointer-events-none" style={{ width, height: TABLE_H * scale }}>
        <div style={{ width: TABLE_W, transform: `scale(${scale})`, transformOrigin: '0 0', WebkitTextSizeAdjust: '100%', textSizeAdjust: '100%' }}>
          <PokerTable {...tableProps(t)} still surface="small" lod={far ? 'far' : undefined} />
        </div>
      </div>
    </TableBigBlind.Provider>
  );
});

function Cell({ t, tw, th, far }: { t: KeyedTable; tw: number; th: number; far: boolean }) {
  const label = tableLabel(t), name = `Table ${label.replace(' · ', ', ')}`;
  const head = (
    <div className="flex items-center gap-s2 whitespace-nowrap overflow-hidden" style={{ height: LABEL_H - SPACE.s1, marginBottom: SPACE.s1 }}>
      <span className="text-body leading-5 font-bold tabular-nums" style={{ color: TEXT }}>{label}</span>
      {t.notice && <span className="text-body leading-5 font-semibold" style={{ color: LOSS }}>{t.notice.kind === 'closed' ? 'Closed' : 'Paused'}</span>}
    </div>
  );
  if (t.off) return (
    <div role="link" aria-disabled="true" data-overview-cell={t.key} aria-label={name} className="block opacity-40" style={{ width: tw }}>
      {head}
      <div className="relative rounded" style={{ width: tw, height: th }}>
        <SmallTable t={t} width={tw} far={far} />
      </div>
    </div>
  );
  return (
    <Link
      href="/"
      prefetch={false}
      data-overview-cell={t.key}
      aria-label={name}
      onClick={e => { if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); pushFocus(t.key); } }}
      className="group block rounded outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[rgb(31,111,196)]"
      style={{ width: tw }}
    >
      {head}
      <div className="relative rounded transition-[transform,box-shadow] duration-150 ease-out group-hover:-translate-y-0.5 group-hover:shadow-[0_0_0_2px_rgba(31,111,196,0.6),0_8px_20px_rgba(15,15,15,0.14)] group-focus-visible:-translate-y-0.5 group-focus-visible:shadow-[0_0_0_2px_rgba(31,111,196,0.6),0_8px_20px_rgba(15,15,15,0.14)]" style={{ width: tw, height: th }}>
        <SmallTable t={t} width={tw} far={far} />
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

function Tables({ tables, place: { room, grid }, onHint }: { tables: KeyedTable[]; place: Place; onHint: (h: number) => void }) {
  const byKey = new Map(tables.map(t => [t.key, t]));
  const { cols, tw, th, gx, rows } = grid;
  return (
    <div data-overview className="absolute inset-0 flex flex-col items-center justify-center">
      {tw > 0 && (
        <div className="flex flex-col items-center" style={{ width: cols * tw + (cols - 1) * gx, rowGap: GY }}>
          {rows.map((row, r) => (
            <div key={r} className="flex justify-center" style={{ columnGap: gx }}>
              {row.map(k => <Cell key={k} t={byKey.get(k)!} tw={tw} th={th} far={tw < room.tableWidth} />)}
            </div>
          ))}
        </div>
      )}
      {tables.some(t => t.off) && <GreyedHint onHeight={onHint} />}
    </div>
  );
}

export default function TablesOverview({ tables, place, seen, onHint, ref }: { tables: KeyedTable[]; place: Place; seen: boolean; onHint: (h: number) => void; ref: React.Ref<HTMLDivElement> }) {
  const { left, top, width, height } = place.room;
  return (
    <div ref={ref} className="absolute z-20" data-hidden={seen ? undefined : ''} style={{ left, top, width, height, ...(seen ? null : { pointerEvents: 'none' }) }} aria-hidden={!seen || undefined}>
      <Tables tables={tables} place={place} onHint={onHint} />
    </div>
  );
}
