"use client";

import { memo } from "react";
import AllInPlate from "./AllInPlate";
import ClockRing from "./ClockRing";
import HoleCards from "./HoleCards";
import { type Seat, chanceText } from "./seats";
import { useFirstFillIn } from "./useFirstFillIn";
import { useBigBlind } from "@/lib/amounts";
import { formatAmount } from "@/lib/format";
import { logoFile, seatTag } from "@/lib/families";
import { CHIP, CHIP_TOP, LOGO, SEAT_SPOTS, TEXT_BOX, bubbleAt, seatPlace } from "./phonePlaces";
import { positionOf } from "@/lib/positions";
import { SPACE } from "@/lib/spacing";
import type { Clock } from "@/lib/stream";
import { CARD } from "@/lib/tableSizes";

export const LOGO_RIM = 'border-2 border-ink shadow-logo!';

function Logo({ name }: { name: string }) {
  const logo = logoFile(name);
  if (!logo) return <span className="text-body font-bold text-ink">{name.slice(0, 2).toUpperCase()}</span>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={logo} alt="" width={28} height={28} />;
}

function Standing({ name, win, allIn, chance }: { name: string } & Pick<Seat, 'win' | 'allIn' | 'chance'>) {
  const bb = useBigBlind();
  if (win) {
    const amount = formatAmount(win.amount, bb);
    return <div data-label data-lcp="seat-label" data-chips={win.amount} className="text-small leading-[14px] font-bold text-win" aria-label={`won ${amount}, ${win.handDesc}`}>+{amount}</div>;
  }
  if (!allIn && chance === undefined) return <div data-label data-lcp="seat-label" className="text-small leading-[14px] text-muted">{seatTag(name)}</div>;
  return (
    <div data-label data-lcp="seat-label" className="flex items-center gap-s1 text-small leading-[14px] font-bold text-ink">
      {allIn && <AllInPlate narrow />}
      {chance !== undefined && <span data-chance={chance ?? ''}>{chanceText(chance)}</span>}
    </div>
  );
}

function Bubble({ text, x, top, align }: { text: string; x: number; top: number; align: 'center' | 'left' }) {
  return (
    <div className={`absolute z-10 rounded-full bg-white px-s2 text-small leading-5 font-bold whitespace-nowrap ${align === 'center' ? '-translate-x-1/2' : ''} motion-safe:animate-[bubble_2s_ease-out_both] text-ink shadow-bubble`}
      style={{ left: x, top }}>
      {text}
    </div>
  );
}

function PhoneSeat({ seat, player, position, active, allIn, chance, win, hand, clock, said, onOpen }: Seat & { clock: Clock | null; said: string | undefined; onOpen: (seat: number) => void }) {
  const bb = useBigBlind(), ref = useFirstFillIn<HTMLDivElement>(hand.fillIn);
  const spot = SEAT_SPOTS[seat], { style, logo: [x, y] } = seatPlace(spot), bubble = bubbleAt(spot);
  const { name, stack } = player, open = () => onOpen(seat);
  return (
    <div ref={ref} data-seat={seat} className={`absolute pointer-events-none transition-opacity ${player.status === 'folded' && !win ? 'opacity-40' : ''}`} style={style}>
      {active && <ClockRing clock={clock} x={x} y={y} />}
      <button type="button" data-model={name} data-lcp="seat-logo" aria-label={name} aria-haspopup="dialog" onClick={open}
        className={`absolute pointer-events-auto cursor-pointer rounded-full bg-white flex items-center justify-center ${LOGO_RIM}`} style={{ left: x - LOGO / 2, top: y - LOGO / 2, width: LOGO, height: LOGO }}>
        <Logo name={name} />
      </button>
      {position && (
        <div data-position title={positionOf(position)?.name ?? position} onClick={open} className={`absolute pointer-events-auto rounded text-small leading-4 font-bold whitespace-nowrap text-center ${positionOf(position)?.tone ?? 'bg-gray-600 text-white'} ring-[1.5px] ring-white`}
          style={{ left: x - CHIP.w / 2, top: y + CHIP_TOP, width: CHIP.w, height: CHIP.h }}>
          {position}
        </div>
      )}
      <div className="absolute flex flex-col items-center pointer-events-auto tabular-nums whitespace-nowrap" style={{ left: x + TEXT_BOX[0], top: y + TEXT_BOX[1], width: TEXT_BOX[2] - TEXT_BOX[0] }}>
        <div data-lcp="seat-stack" data-chips={stack} className="text-small leading-[14px] font-bold text-ink">{formatAmount(stack, bb)}</div>
        <Standing name={name} win={win} allIn={allIn} chance={chance} />
      </div>
      <div className="absolute pointer-events-auto" style={{ left: x + spot.cards[0] - CARD.phone.w - SPACE.s1 / 2, top: y + spot.cards[1] - CARD.phone.h / 2 }}>
        <HoleCards cards={player.holeCards} hand={hand.number} landAt={hand.cardsLandAt?.[seat]} size="phone" />
      </div>
      {said && <Bubble text={said} x={x + bubble.x} top={y + bubble.top} align={bubble.align} />}
    </div>
  );
}

export default memo(PhoneSeat);
