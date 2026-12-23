"use client";

import PhoneFelt from "@/components/table/PhoneFelt";
import PhoneSeat, { LOGO_RIM } from "@/components/table/PhoneSeat";
import SeatStats from "@/components/SeatStats";
import { GRID } from "@/components/TableFelt";
import { PhoneBet } from "@/components/table/Bet";
import type { Felt } from "@/components/table/felt";
import type { Said, Seat } from "@/components/table/seats";
import { useSeatCard } from "@/components/table/useSeatCard";
import { FELT, LOGO, MIDDLE, POT_TOP, SEAT_SPOTS, type Spot, css, seatPlace } from "@/lib/phoneTable";
import type { ModelStats } from "@/lib/stats";
import type { Clock } from "@/lib/stream";

const OVAL = { left: FELT.side, right: FELT.side, top: FELT.top, bottom: FELT.bottom, borderRadius: '50%', ...GRID, boxShadow: 'rgba(15, 15, 15, 0.1) 0px 0px 0px 1px, rgba(15, 15, 15, 0.06) 0px 6px 24px' };
const FELT_TOP = { top: css([MIDDLE[0], MIDDLE[1] + POT_TOP]) };
const betPlace = ({ x, y, bet }: Spot) => ({ left: css([x[0], x[1] + bet[0]]), top: css([y[0], y[1] + bet[1]]), transform: 'translate(-50%, -50%)' });

function BlankSeat({ seat }: { seat: number }) {
  const { style, logo: [x, y] } = seatPlace(SEAT_SPOTS[seat]);
  return (
    <div data-seat={seat} className="absolute pointer-events-none" style={style}>
      <div className="absolute rounded-full bg-white" style={{ left: x - LOGO / 2, top: y - LOGO / 2, width: LOGO, height: LOGO, ...LOGO_RIM }} />
    </div>
  );
}

export default function PhoneTable({ seats, felt, clock, bubble, stats }: { seats: Seat[]; felt: Felt; clock: Clock | null; bubble: Said['bubble']; stats: Record<string, ModelStats> | undefined }) {
  const { table, card, open, close } = useSeatCard();
  const asked = card && seats[card.seat]?.player.name;
  return (
    <div ref={table} data-oval className="md:hidden relative w-full" style={{ height: 'var(--oval-h)', marginTop: 'calc(var(--phone-slack, 0px) / 2)' }}>
      <div data-felt-oval aria-hidden className="absolute bg-white" style={OVAL} />
      <div className="absolute left-1/2 -translate-x-1/2 w-[180px] h-[116px]" style={FELT_TOP}><PhoneFelt felt={felt} /></div>
      {SEAT_SPOTS.map((spot, seat) => <PhoneBet key={seat} seat={seat} amount={felt.bets[seat] ?? 0} style={betPlace(spot)} />)}
      {SEAT_SPOTS.map((_, i) => {
        const seat = seats[i];
        if (felt.blank) return <BlankSeat key={i} seat={i} />;
        return (
          <span key={seat?.player.id ?? i} className="contents">
            {seat && <PhoneSeat {...seat} clock={seat.active ? clock : null} said={bubble?.seat === i ? bubble.text : undefined} onOpen={open} />}
          </span>
        );
      })}
      {asked && <SeatStats name={asked} stats={stats?.[asked]} at={card.at} onClose={close} />}
    </div>
  );
}
