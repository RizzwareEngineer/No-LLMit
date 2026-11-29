'use client';

import { memo } from 'react';
import PokerTable from '@/components/PokerTable';
import Fit from '@/components/Fit';
import { TableBigBlind } from '@/lib/amounts';
import { MUTED, TEXT } from '@/lib/stats';
import type { TableView } from '@/lib/stream';
import { shellTables } from '@/lib/shells';
import { parseShells, useShellsKey } from '@/lib/tableSwitches';
import { GX, GY, LABEL_H, TABLE_H, TABLE_W, gridOf } from '@/lib/tableGrid';


type KeyedTable = TableView & { key: string };

const CARD = { boxShadow: 'rgba(15, 15, 15, 0.1) 0px 0px 0px 1px, rgba(15, 15, 15, 0.1) 0px 2px 4px' };
const DOWN = 'rgb(200, 50, 50)';
// The stats tile-to-card glide's curve (Section's glideEase), shorter: a table is one picture, not a card's content.
export const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
export const ZOOM_MS = 360;

const stakesOf = (t: TableView) => t.gameState?.stakes ?? { smallBlind: 0, bigBlind: 0 };
export const stakesLabel = (t: TableView) => { const { smallBlind, bigBlind } = stakesOf(t); return `${smallBlind}/${bigBlind}`; };
// "5/10 · 200 bb": the stakes and the deepest a seat starts (the rebuy), in big blinds.
export const tableLabel = (t: TableView) => {
  const { smallBlind, bigBlind } = stakesOf(t);
  return `${smallBlind}/${bigBlind}${t.startingStack && bigBlind ? ` · ${t.startingStack / bigBlind} bb` : ''}`;
};

export function gridFor(n: number, w: number, h: number) {
  return gridOf(Array.from({ length: n }, (_, i) => `x${i}`), w, h);
}

// PokerTable's props for a table drawn small (page.tsx works out the focused table's own).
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

// The desktop table drawn `width` px across as one picture (Fit's transform), in its own big blind. Not interactive: the
// Memoized: every stream message renders the page, and a table unchanged by it keeps its object (useGameState).
const SmallTable = memo(function SmallTable({ t, width, far = false, farther = false, named = false }: { t: TableView; width: number; far?: boolean; farther?: boolean; named?: boolean }) {
  return (
    <TableBigBlind.Provider value={stakesOf(t).bigBlind || null}>
      <div data-small-table inert={!named || undefined} aria-hidden={!named || undefined} className={named ? 'pointer-events-none' : undefined} style={{ width }}>
        <Fit w={TABLE_W}><PokerTable {...smallTable(t)} still lod={far ? { k: TABLE_W / width, farther } : null} /></Fit>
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

// A neighbouring table at the stage's edge (page.tsx measures the room): with room, its live table (or, ?edges=outline,
// only its outline) faded and partly out of the box, its label in the box's free corner next to the stage, never over
// its seats; without room, a slim tab with its label at that edge. A click or the arrow key goes there.
export type EdgeRoom = { box: { left: number; top: number; width?: number; height?: number; transform?: string }; tab: boolean };
const ARROW = { left: '←', right: '→', up: '↑', down: '↓' };
export function Edge({ t, dir, variant, room, width, onGo }: {
  t: KeyedTable; dir: 'left' | 'right' | 'up' | 'down'; variant: 'live' | 'outline'; room: EdgeRoom; width: number; onGo: () => void;
}) {
  const label = tableLabel(t), { box } = room, bw = box.width ?? 0, bh = box.height ?? 0;
  const pill = `rounded bg-white px-1.5 text-small leading-5 font-bold whitespace-nowrap tabular-nums`;
  const name = `Table ${label.replace(' · ', ', ')}`;
  if (room.tab) return (
    <button type="button" data-edge={dir} data-edge-tab aria-label={name} onClick={onGo} style={{ ...box, color: TEXT, ...CARD }}
      className={`absolute z-20 flex items-center justify-center gap-1 ${pill} opacity-70 hover:opacity-100 focus-visible:opacity-100 transition-opacity outline-none focus-visible:outline-2 focus-visible:outline-[rgb(31,111,196)] ${dir === 'left' || dir === 'right' ? '[writing-mode:vertical-rl]' : ''}`}>
      <span aria-hidden className="[writing-mode:horizontal-tb]" style={{ color: MUTED }}>{ARROW[dir]}</span>{label}
    </button>
  );
  const h = TABLE_H * (width / TABLE_W), side = dir === 'left' || dir === 'right';
  // The table runs out of the box on the side away from the stage, so the part showing is the side nearest it.
  const place = dir === 'left' ? { right: 0, top: (bh - h) / 2 } : dir === 'right' ? { left: 0, top: (bh - h) / 2 }
    : dir === 'up' ? { bottom: 0, left: (bw - width) / 2 } : { top: 0, left: (bw - width) / 2 };
  // The label in the free room the table leaves: over it beside the stage (left, right), beside it (up, down).
  const labelAt = side ? { top: Math.max(0, (bh - h) / 2 - 26), ...(dir === 'left' ? { right: 0 } : { left: 0 }) } : { left: 0, top: '50%', transform: 'translateY(-50%)' };
  return (
    <button type="button" data-edge={dir} aria-label={name} onClick={onGo}
      className="group absolute z-20 rounded outline-none focus-visible:outline-2 focus-visible:outline-[rgb(31,111,196)]" style={box}>
      <div className="absolute inset-0 overflow-hidden opacity-35 group-hover:opacity-60 group-focus-visible:opacity-60 transition-opacity">
        <div className="absolute" style={{ ...place, width, height: h }}>
          {variant === 'live' ? <SmallTable t={t} width={width} />
            : <div className="w-full h-full rounded" style={{ boxShadow: 'inset 0 0 0 1.5px rgba(55, 53, 47, 0.45)' }} />}
        </div>
      </div>
      <span data-edge-label className={`absolute ${pill} opacity-80 group-hover:opacity-100`} style={{ ...labelAt, color: TEXT, ...CARD }}>{label}</span>
    </button>
  );
}
