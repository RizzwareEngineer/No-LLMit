"use client";

import { SeatChips, SeatStack } from "@/components/StackGlyph";
import Card from "@/components/Card";
import FitName from "@/components/FitName";
import LLMLogo from "@/components/LLMLogo";
import { memo, useRef, useState } from "react";
import { motion } from "motion/react";
import { PlayerState } from "@/lib/api";
import { formatAmount, useBigBlind } from "@/lib/amounts";
import { useFillIn } from "@/lib/boxes";
import { CARD_CLASS, SEAT_GAP, SEAT_LOGO } from "@/lib/sizes";
import { BLUE, MUTED, SHADOW, TEXT } from "@/lib/tokens";
import { positionOf } from "@/lib/positions";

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
  fillIn?: boolean;
  allIn?: boolean;
  chance?: number | null;
}

const chanceText = (chance: number | null) => (chance === null ? '—' : `${chance}%`);

function AllInPlate() {
  return (
    <span data-all-in className={`inline-flex items-center rounded-full px-s2 text-small leading-4 font-bold uppercase tracking-wider whitespace-nowrap text-white`}
      style={{ background: TEXT, boxShadow: '0 0 0 1.5px white' }}>
      All-in
    </span>
  );
}

const sameProps = (a: PlayerProps, b: PlayerProps) => (Object.keys({ ...a, ...b }) as (keyof PlayerProps)[]).every(k =>
  k === 'dealDelays' ? a.dealDelays === b.dealDelays || (!!a.dealDelays && !!b.dealDelays && a.dealDelays.length === b.dealDelays.length && a.dealDelays.every((d, i) => d === b.dealDelays![i]))
  : Object.is(a[k], b[k]));

export default memo(Player, sameProps);

function Player({ player, active, position, winAmount, winDesc, isThinking = false, showAction = true, seatIdx, handNumber = 0, dealDelays, fillIn = true, allIn = false, chance }: PlayerProps) {
  const bb = useBigBlind();
  const cards = player.holeCards || [];
  const positionColor = position ? positionOf(position)?.tone ?? 'bg-gray-600 text-white' : '';
  const folded = player.status === 'folded';
  const isWinner = winAmount !== undefined && winAmount > 0;
  const seatBg = isWinner ? 'rgb(237, 253, 244)' : '#ffffff';
  const ref = useRef<HTMLDivElement>(null);
  const [fill] = useState(fillIn);
  useFillIn(ref, fill);

  const hole = (
    <div data-hole className="flex flex-row items-center shrink-0 gap-s1">
      {cards.length > 0 ? (
        cards.map((card, i) => (
          <motion.div
            key={`${handNumber}-${card}-${i}`}
            initial={dealDelays ? { opacity: 0 } : false}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.1, delay: dealDelays?.[i] ?? 0 }}
          >
            <Card value={card} className={CARD_CLASS} />
          </motion.div>
        ))
      ) : (
        <>
          <Card value="" className={CARD_CLASS} />
          <Card value="" className={CARD_CLASS} />
        </>
      )}
    </div>
  );
  const badge = position && (
    <div
      data-position
      {...(position === 'BTN' ? { 'data-lod-btn': '' } : { 'data-lod-text': '' })}
      className={`min-w-8 px-s1 text-small leading-4 rounded font-bold shrink-0 text-center whitespace-nowrap ${positionColor}`}
      title={positionOf(position)?.name ?? position}
    >
      {position}
    </div>
  );
  const dim = folded && !isWinner ? "opacity-40" : "";
  const seatBox = `overflow-hidden relative ${active ? "border-animation" : ""} h-full w-full flex flex-col ${dim} transition-colors rounded`;
  const seatStyle = { boxShadow: SHADOW, background: seatBg };

  return (
    <div 
      ref={ref}
      data-seat={seatIdx}
      data-desk-seat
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
        <div data-seat-top className="flex items-start justify-between min-w-0 p-s3 pb-0" style={{ columnGap: SEAT_GAP.badge }}>
          <div className="flex items-center min-w-0" style={{ columnGap: SEAT_GAP.logo }}>
            <LLMLogo model={player.name} size={SEAT_LOGO} lodGrow />
            <div data-lod-text className="flex flex-col min-w-0 leading-[16.5px]">
              <FitName name={player.name} linked className="text-small font-bold" style={{ color: TEXT }} />
              <div className="relative">
                <div data-chips={player.stack} className="w-fit text-small tabular-nums whitespace-nowrap" style={{ color: MUTED }}>{formatAmount(player.stack, bb)}</div>
                <SeatChips stack={player.stack} name={player.name} text={formatAmount(player.stack, bb)} />
              </div>
            </div>
          </div>
          {badge}
        </div>

        <div className="mt-auto flex min-w-0 items-end justify-between gap-s2 p-s3 pt-0">
          <div data-lod-text className="relative z-10 flex flex-col items-start min-w-0 gap-s1 mb-s1">
            {!isWinner && chance !== undefined && (
              <span data-chance={chance ?? ''} title="Chance to win" className="text-body leading-5 font-bold tabular-nums" style={{ color: chance === null ? MUTED : TEXT }}>{chanceText(chance)}</span>
            )}
            {isWinner ? (
              <div className="flex flex-col max-w-full min-w-0 text-small leading-[14px] break-words" style={{ color: 'var(--win)' }}>
                <span data-chips={winAmount} className="font-bold tabular-nums whitespace-nowrap">+{formatAmount(winAmount, bb)}</span>
                {winDesc && <span>({winDesc})</span>}
              </div>
            ) : allIn ? (
              <AllInPlate />
            ) : chance !== undefined ? null : player.lastAction && showAction ? (
              <div className="flex flex-row items-center gap-s1 min-w-0 overflow-hidden">
                <div data-action className="text-small uppercase font-bold tracking-wider shrink-0" style={{ color: TEXT }}>
                  {player.lastAction}
                </div>
                {(player.lastAmount ?? 0) > 0 && (
                  <div data-chips={player.lastAmount} className="text-small shrink-0 tabular-nums" style={{ color: MUTED }}>{formatAmount(player.lastAmount ?? 0, bb)}</div>
                )}
              </div>
            ) : player.currentBet > 0 ? (
              <div data-action className="caps truncate">
                {position === 'SB' ? 'SMALL BLIND' : position === 'BB' ? 'BIG BLIND' : <>BET <span data-chips={player.currentBet}>{formatAmount(player.currentBet, bb)}</span></>}
              </div>
            ) : (
              <div data-action className="caps truncate" style={isThinking ? { color: BLUE } : undefined}>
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
