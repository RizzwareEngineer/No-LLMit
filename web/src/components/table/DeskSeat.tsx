"use client";

import { memo } from "react";
import FitName from "@/components/FitName";
import LLMLogo from "@/components/LLMLogo";
import { SeatChips, SeatStack } from "./StackGlyph";
import AllInPlate from "./AllInPlate";
import HoleCards from "./HoleCards";
import { type Seat, chanceText, statusWord } from "./seats";
import { useFirstFillIn } from "./useFirstFillIn";
import type { PlayerStatePayload } from "@/lib/contract";
import { actionLabel } from "@/lib/actions";
import { useBigBlind } from "@/lib/amounts";
import { formatAmount } from "@/lib/format";
import { positionOf } from "@/lib/positions";
import { SEAT_GAP, SEAT_LOGO } from "@/lib/tableSizes";
import { BLUE, MUTED, SHADOW, TEXT, WIN } from "@/lib/tokens";

const BLIND: Record<string, string> = { SB: 'SMALL BLIND', BB: 'BIG BLIND' };

function PositionBadge({ position }: { position: string }) {
  const { name, tone } = positionOf(position) ?? { name: position, tone: 'bg-gray-600 text-white' };
  return (
    <div data-position {...(position === 'BTN' ? { 'data-lod-btn': '' } : { 'data-lod-text': '' })} title={name}
      className={`min-w-8 px-s1 text-small leading-4 rounded font-bold shrink-0 text-center whitespace-nowrap ${tone}`}>
      {position}
    </div>
  );
}

function LastMove({ player: { status, currentBet, lastAction, lastAmount = 0, acted }, position, thinking }: { player: PlayerStatePayload; position: string; thinking: boolean }) {
  const bb = useBigBlind();
  if (lastAction && acted) return (
    <div className="flex flex-row items-center gap-s1 min-w-0 overflow-hidden">
      <div data-action className="text-small uppercase font-bold tracking-wider shrink-0" style={{ color: TEXT }}>{actionLabel(lastAction)}</div>
      {lastAmount > 0 && <div data-chips={lastAmount} className="text-small shrink-0 tabular-nums" style={{ color: MUTED }}>{formatAmount(lastAmount, bb)}</div>}
    </div>
  );
  if (currentBet > 0) return (
    <div data-action className="caps truncate">{BLIND[position] ?? <>BET <span data-chips={currentBet}>{formatAmount(currentBet, bb)}</span></>}</div>
  );
  return <div data-action className="caps truncate" style={thinking ? { color: BLUE } : undefined}>{statusWord(status, thinking)}</div>;
}

function Standing({ player, position, win, allIn, chance, thinking }: Pick<Seat, 'player' | 'position' | 'win' | 'allIn' | 'chance'> & { thinking: boolean }) {
  const bb = useBigBlind();
  if (win) return (
    <div className="flex flex-col max-w-full min-w-0 text-small leading-[14px] break-words" style={{ color: WIN }}>
      <span data-chips={win.amount} className="font-bold tabular-nums whitespace-nowrap">+{formatAmount(win.amount, bb)}</span>
      {win.handDesc && <span>({win.handDesc})</span>}
    </div>
  );
  return (
    <>
      {chance !== undefined && <span data-chance={chance ?? ''} title="Chance to win" className="text-body leading-5 font-bold tabular-nums" style={{ color: chance === null ? MUTED : TEXT }}>{chanceText(chance)}</span>}
      {allIn ? <AllInPlate /> : chance === undefined && <LastMove player={player} position={position} thinking={thinking} />}
    </>
  );
}

function DeskSeat({ seat, player, position, active, allIn, chance, win, hand, thinking }: Seat & { thinking: boolean }) {
  const bb = useBigBlind(), ref = useFirstFillIn<HTMLDivElement>(hand.fillIn);
  const { name, stack } = player, stackText = formatAmount(stack, bb);
  return (
    <div ref={ref} data-seat={seat} data-desk-seat style={{ boxShadow: SHADOW, background: win ? 'rgb(237, 253, 244)' : '#ffffff' }}
      className={`overflow-hidden relative ${active ? 'border-animation' : ''} h-full w-full flex flex-col ${player.status === 'folded' && !win ? 'opacity-40' : ''} transition-colors rounded`}>
      <div className="relative flex-1 flex flex-col overflow-hidden transition-colors bg-inherit hover:bg-[rgba(55,53,47,0.03)]">
        <SeatStack stack={stack} name={name} />
        <div data-seat-top className="flex items-start justify-between min-w-0 p-s3 pb-0" style={{ columnGap: SEAT_GAP.badge }}>
          <div className="flex flex-1 items-center min-w-0" style={{ columnGap: SEAT_GAP.logo }}>
            <LLMLogo model={name} size={SEAT_LOGO} lodGrow />
            <div className="relative flex flex-1 min-w-0">
              <div data-lod-text className="flex flex-col min-w-0 leading-[16.5px]">
                <div className="truncate max-w-full text-small font-bold" style={{ color: TEXT }} title={name}><FitName name={name} /></div>
                <div className="relative">
                  <div data-chips={stack} className="w-fit text-small tabular-nums whitespace-nowrap" style={{ color: MUTED }}>{stackText}</div>
                  <SeatChips stack={stack} name={name} text={stackText} />
                </div>
              </div>
            </div>
          </div>
          {position && <PositionBadge position={position} />}
        </div>
        <div className="mt-auto flex min-w-0 items-end justify-between gap-s2 p-s3 pt-0">
          <div data-lod-text className="relative z-10 flex flex-col items-start min-w-0 gap-s1 mb-s1">
            <Standing player={player} position={position} win={win} allIn={allIn} chance={chance} thinking={thinking} />
          </div>
          <HoleCards cards={player.holeCards} hand={hand.number} landAt={hand.cardsLandAt?.[seat]} size="desk" />
        </div>
      </div>
    </div>
  );
}

export default memo(DeskSeat);
