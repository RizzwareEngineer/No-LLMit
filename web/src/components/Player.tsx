"use client";

import { SeatChips, SeatStack } from "@/components/StackGlyph";
import Card from "@/components/Card";
import FitName from "@/components/FitName";
import LLMLogo from "@/components/LLMLogo";
import { logoFile } from "@/lib/families";
import { CHIP, CHIP_TOP, LOGO, TEXT_BOX, type Spot, bubbleAt, seatLabel, seatPlace } from "@/lib/phoneTable";
import { useRef, useState } from "react";
import { motion } from "motion/react";
import { PlayerState } from "@/lib/api";
import { formatAmount, useBigBlind } from "@/lib/amounts";
import { BLUE, MUTED, modelHref } from "@/lib/stats";
import { HOLE_OVERLAP_C, cardClassOf, useCardLook, useCardSize } from "@/lib/tableSwitches";
import { useFillIn } from "@/lib/boxes";
import { arrivedClock, clockMs, clockShare, type Clock } from "@/lib/stream";
import { useSecondsDraw } from "@/hooks/useSecondsDraw";

const RING_R = 27, RING_C = 2 * Math.PI * RING_R;

interface PlayerProps {
  player: PlayerState;
  active?: boolean;
  position?: string;
  winAmount?: number;
  winDesc?: string;
  isThinking?: boolean;
  showAction?: boolean;
  seatIdx?: number;
  handNumber?: number;
  dealDelays?: number[];
  compact?: boolean;
  spot?: Spot;
  ring?: Clock | null;
  bubble?: string;
  onOpen?: () => void;
  fillIn?: boolean;
}

const POSITION_COLORS: Record<string, string> = {
  'BTN': 'bg-amber-700 text-white',
  'SB': 'bg-blue-600 text-white',
  'BB': 'bg-blue-700 text-white',
  'UTG': 'bg-red-700 text-white',
  'UTG+1': 'bg-red-600 text-white',
  'MP': 'bg-orange-700 text-white',
  'MP+1': 'bg-purple-700 text-white',
  'HJ': 'bg-purple-600 text-white',
  'CO': 'bg-green-700 text-white',
};

export const LOGO_RIM = { border: '2px solid rgb(55, 53, 47)', boxShadow: 'rgba(15, 15, 15, 0.1) 0px 2px 4px' } as const;

function getPositionFullName(pos: string): string {
  const names: Record<string, string> = {
    'BTN': 'Button (Dealer)',
    'SB': 'Small Blind',
    'BB': 'Big Blind',
    'UTG': 'Under The Gun',
    'UTG+1': 'Under The Gun +1',
    'MP': 'Middle Position',
    'MP+1': 'Middle Position +1',
    'HJ': 'Hijack',
    'CO': 'Cutoff',
  };
  return names[pos] || pos;
}

export default function Player({ player, active, position, winAmount, winDesc, isThinking = false, showAction = true, seatIdx, handNumber = 0, dealDelays, compact = false, spot, ring, bubble, onOpen, fillIn = true }: PlayerProps) {
  const bb = useBigBlind();
  const cards = player.holeCards || [];
  const positionColor = position ? POSITION_COLORS[position] || 'bg-gray-600 text-white' : '';
  const folded = player.status === 'folded';
  const isWinner = winAmount !== undefined && winAmount > 0;
  const size = useCardSize(), look = useCardLook();
  const cardClass = cardClassOf(size, look);
  const overlap = look === 'c' ? HOLE_OVERLAP_C[size] : 0;
  const seatBg = isWinner ? 'rgb(237, 253, 244)' : '#ffffff';
  const ref = useRef<HTMLDivElement>(null);
  const arc = useRef<SVGCircleElement>(null);
  useSecondsDraw(ring ? now => clockMs(arrivedClock(ring), now) : null, s => {
    const e = arc.current;
    if (!e) return;
    e.setAttribute('stroke-dashoffset', String(RING_C * (1 - (s === null || !ring ? 1 : clockShare(s, ring.budgetMs)))));
    e.setAttribute('stroke', s !== null && s <= 5 ? 'rgb(235, 87, 87)' : BLUE);
  }, () => !!ring && arrivedClock(ring).running);
  const [fill] = useState(fillIn);
  useFillIn(ref, fill);

  const hole = (
    <div data-hole className={`flex flex-row items-center shrink-0 ${overlap ? '[&>*+*]:-ml-[var(--hole-overlap)]' : 'gap-1'}`} style={overlap ? { ['--hole-overlap' as string]: `${overlap}px` } : undefined}>
      {cards.length > 0 ? (
        cards.map((card, i) => (
          <motion.div
            key={`${handNumber}-${card}-${i}`}
            initial={dealDelays ? { opacity: 0 } : false}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.1, delay: dealDelays?.[i] ?? 0 }}
          >
            <Card value={card} className={cardClass} covered={i < cards.length - 1 ? overlap : 0} />
          </motion.div>
        ))
      ) : (
        <>
          <Card value="" className={cardClass} covered={overlap} />
          <Card value="" className={cardClass} />
        </>
      )}
    </div>
  );
  const badge = position && (
    <div
      data-position
      {...(position === 'BTN' ? { 'data-lod-btn': '' } : { 'data-lod-text': '' })}
      className={`min-w-8 px-1 text-fine leading-4 rounded font-bold shrink-0 text-center whitespace-nowrap ${positionColor}`}
      title={getPositionFullName(position)}
    >
      {position}
    </div>
  );
  const dim = folded && !isWinner ? "opacity-40" : "";
  const seatBox = `overflow-hidden relative ${active ? "border-animation" : ""} h-full w-full flex flex-col ${dim} transition-colors rounded`;
  const seatStyle = { boxShadow: 'rgba(15, 15, 15, 0.1) 0px 0px 0px 1px, rgba(15, 15, 15, 0.1) 0px 2px 4px', background: seatBg };

  if (compact && spot) {
    const place = seatPlace(spot), [ox, oy] = place.logo, logo = logoFile(player.name);
    const c = spot.cards, R = RING_R, C = RING_C, tb = TEXT_BOX, say = bubbleAt(spot);
    return (
      <div ref={ref} data-seat={seatIdx} className={`absolute pointer-events-none transition-opacity ${folded && !isWinner ? 'opacity-40' : ''}`} style={place.style}>
        {active && (
          <svg data-clock-ring aria-hidden width={2 * R + 4} height={2 * R + 4} className="absolute -rotate-90" style={{ left: ox - R - 2, top: oy - R - 2 }}>
            <circle cx={R + 2} cy={R + 2} r={R} fill="none" stroke="rgba(31, 111, 196, 0.15)" strokeWidth={3} />
            <circle ref={arc} cx={R + 2} cy={R + 2} r={R} fill="none" strokeWidth={3} strokeLinecap="round"
              strokeDasharray={C} className="motion-safe:transition-[stroke-dashoffset] motion-safe:duration-1000 motion-safe:ease-linear" />
          </svg>
        )}
        <a data-lcp="seat-logo" href={modelHref(player.name)} aria-label={player.name} aria-haspopup={onOpen ? 'dialog' : undefined}
          onClick={e => { if (onOpen && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); onOpen(); } }} className="absolute pointer-events-auto rounded-full bg-white flex items-center justify-center" style={{ left: ox - LOGO / 2, top: oy - LOGO / 2, width: LOGO, height: LOGO, ...LOGO_RIM }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {logo ? <img src={logo} alt="" width={28} height={28} /> : <span className="text-body font-bold" style={{ color: 'rgb(55, 53, 47)' }}>{player.name.slice(0, 2).toUpperCase()}</span>}
        </a>
        {position && (
          <div data-position title={getPositionFullName(position)} onClick={onOpen} className={`absolute pointer-events-auto rounded text-fine leading-4 font-bold whitespace-nowrap text-center ${positionColor}`}
            style={{ left: ox - CHIP.w / 2, top: oy + CHIP_TOP, width: CHIP.w, height: CHIP.h, boxShadow: '0 0 0 1.5px white' }}>
            {position}
          </div>
        )}
        <div className="absolute flex flex-col items-center pointer-events-auto tabular-nums whitespace-nowrap" style={{ left: ox + tb[0], top: oy + tb[1], width: tb[2] - tb[0] }}>
          <div data-lcp="seat-stack" data-chips={player.stack} className="text-small leading-[14px] font-bold" style={{ color: 'rgb(55, 53, 47)' }}>{formatAmount(player.stack, bb)}</div>
          {isWinner
            ? <div data-label data-lcp="seat-label" data-chips={winAmount} className="text-fine leading-[14px] font-bold" style={{ color: 'rgb(15, 123, 108)' }} aria-label={`won ${formatAmount(winAmount, bb)}, ${winDesc}`}>+{formatAmount(winAmount, bb)}</div>
            : <div data-label data-lcp="seat-label" className="text-fine leading-[14px]" style={{ color: MUTED }}>{seatLabel(player.name)}</div>}
        </div>
        <div className="absolute pointer-events-auto" style={look === 'c' ? { left: ox + c[0] - (2 * 31 - overlap) / 2, top: oy + c[1] - 22 } : { left: ox + c[0] - 30, top: oy + c[1] - 20 }}>{hole}</div>
        {bubble && (
          <div data-bubble className={`absolute z-10 rounded-full bg-white px-2 text-small leading-5 font-bold whitespace-nowrap ${say.align === 'center' ? '-translate-x-1/2' : ''} motion-safe:animate-[bubble_2s_ease-out_both]`}
            style={{ left: ox + say.x, top: oy + say.top, color: 'rgb(55, 53, 47)', boxShadow: 'rgba(15, 15, 15, 0.12) 0px 0px 0px 1px, rgba(15, 15, 15, 0.12) 0px 2px 6px' }}>
            {bubble}
          </div>
        )}
      </div>
    );
  }

  return (
    <div 
      ref={ref}
      data-seat={seatIdx}
      data-desk-seat
      data-out={player.status === 'folded' || player.status === 'eliminated' || undefined}
      className={seatBox}
      style={seatStyle}
    >
      <div 
        className="relative flex-1 flex flex-col overflow-hidden transition-colors"
        style={{ background: 'inherit' }}
        onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = 'rgba(55, 53, 47, 0.03)'; }}
        onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'inherit'; }}
      >
        <SeatStack stack={player.stack} name={player.name} />
        <div data-seat-top className="flex items-start justify-between min-w-0 gap-2 p-3 pb-0">
          <div className="flex items-center min-w-0 gap-2">
            <LLMLogo model={player.name} size={20} lodGrow />
            <div data-lod-text className="flex flex-col min-w-0">
              <FitName name={player.name} className="text-fine font-bold" style={{ color: 'rgb(55, 53, 47)' }} />
              <div className="relative">
                <div data-chips={player.stack} className="w-fit text-fine tabular-nums whitespace-nowrap" style={{ color: MUTED }}>{formatAmount(player.stack, bb)}</div>
                <SeatChips stack={player.stack} name={player.name} text={formatAmount(player.stack, bb)} />
              </div>
            </div>
          </div>
          {badge}
        </div>

        <div data-seat-bottom className="mt-auto flex min-w-0 items-end justify-between gap-2 p-3 pt-0">
          <div data-lod-text className="flex items-center min-w-0 gap-2 mb-0.5">
            {isWinner ? (
              <div className="flex flex-row items-center gap-1 min-w-0">
                <span data-chips={winAmount} className="font-bold text-fine shrink-0 tabular-nums" style={{ color: 'rgb(15, 123, 108)' }}>+{formatAmount(winAmount, bb)}</span>
                <span className="text-fine truncate min-w-0" style={{ color: 'rgb(15, 123, 108)' }}>({winDesc})</span>
              </div>
            ) : player.lastAction && showAction ? (
              <div className="flex flex-row items-center gap-1 min-w-0 overflow-hidden">
                <div data-action className="text-fine uppercase font-bold tracking-wider shrink-0" style={{ color: 'rgb(55, 53, 47)' }}>
                  {player.lastAction}
                </div>
                {(player.lastAmount ?? 0) > 0 && (
                  <div data-chips={player.lastAmount} className="text-fine shrink-0 tabular-nums" style={{ color: MUTED }}>{formatAmount(player.lastAmount ?? 0, bb)}</div>
                )}
              </div>
            ) : player.currentBet > 0 ? (
              <div data-action className="text-fine uppercase tracking-wider truncate" style={{ color: MUTED }}>
                {position === 'SB' ? 'SMALL BLIND' : position === 'BB' ? 'BIG BLIND' : <>BET <span data-chips={player.currentBet}>{formatAmount(player.currentBet, bb)}</span></>}
              </div>
            ) : (
              <div data-action className="text-fine uppercase truncate" style={{ color: isThinking ? BLUE : MUTED }}>
                {player.status === 'folded' ? 'FOLD' : 
                 player.status === 'all-in' ? 'ALL-IN' :
                 player.status === 'eliminated' ? 'OUT' : 
                 isThinking ? 'THINKING' : 'WAITING'}
              </div>
            )}
          </div>
          {hole}
        </div>
      </div>
    </div>
  );
}
