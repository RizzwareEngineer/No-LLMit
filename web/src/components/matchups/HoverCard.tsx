import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { type Cell, type MatchupRow, NEVER_MET } from '@/components/matchups/matchups';
import { placeBeside } from '@/components/matchups/place';
import type { Spot } from '@/components/matchups/useHover';
import { signed } from '@/lib/format';
import { MIN_PAIR_HANDS, chips, netColor, plural } from '@/lib/stats';
import { MUTED, TEXT, TIP_SHADOW } from '@/lib/tokens';

const WIDEST = 480, MARGIN = 8;
const Bold = ({ children }: { children: React.ReactNode }) => <span className="font-bold">{children}</span>;
const Line = ({ children }: { children: React.ReactNode }) => <div style={{ color: MUTED }}>{children}</div>;

function Pair({ cell: { row, col, met } }: { cell: Cell }) {
  if (!met) return <div><Bold>{row}</Bold> and <Bold>{col}</Bold> {NEVER_MET}.</div>;
  return (
    <>
      <div><Bold>{row}</Bold> <span className="font-bold" style={{ color: netColor(met.bb) }}>{signed(met.bb)} bb/100</span> against <Bold>{col}</Bold></div>
      <Line>{plural(met.hands, 'hand')} together, {chips(met.chips)} chips.</Line>
      {met.pots !== null && <Line>{plural(met.pots, 'pot')} both played</Line>}
      {met.few && <Line>Under {MIN_PAIR_HANDS} hands together: mostly luck so far.</Line>}
    </>
  );
}

function usePlace({ at, host }: Spot) {
  const card = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = card.current!, box = host.getBoundingClientRect(), scale = box.width / (host.offsetWidth || box.width) || 1;
    const room = { left: Math.max(box.left, 0) + MARGIN, top: Math.max(box.top, 0) + MARGIN, right: Math.min(box.right, innerWidth) - MARGIN, bottom: Math.min(box.bottom, innerHeight) - MARGIN };
    const { left, top } = placeBeside(at, { width: el.offsetWidth * scale, height: el.offsetHeight * scale }, room);
    el.style.left = `${(left - box.left) / scale - host.clientLeft}px`;
    el.style.top = `${(top - box.top) / scale - host.clientTop}px`;
  }, [at, host]);
  return card;
}

function Card({ spot, children }: { spot: Spot; children: React.ReactNode }) {
  return (
    <div
      ref={usePlace(spot)}
      role="tooltip"
      className="absolute z-10 pointer-events-none rounded bg-white px-s3 py-s2 text-body leading-snug tabular-nums w-max"
      style={{ left: 0, top: 0, maxWidth: `min(${WIDEST}px, 100% - ${2 * MARGIN}px, 100vw - ${2 * MARGIN}px)`, color: TEXT, boxShadow: TIP_SHADOW }}
    >
      {children}
    </div>
  );
}

export default function HoverCard({ spot, rows }: { spot: Spot | null; rows: MatchupRow[] }) {
  if (!spot) return null;
  const col = rows.findIndex(r => r.name === spot.col), cell = rows.find(r => r.name === spot.row)?.cells[col];
  if (col < 0 || (spot.row !== null && !cell)) return null;
  return createPortal(
    <Card spot={spot}>{cell ? <Pair cell={cell} /> : <div><span style={{ color: MUTED }}>{col + 1}</span> <Bold>{spot.col}</Bold></div>}</Card>,
    spot.host,
  );
}
