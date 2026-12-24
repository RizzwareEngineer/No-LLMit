'use client';

import PhoneFelt from './PhoneFelt';
import PhoneSeat, { LOGO_RIM } from './PhoneSeat';
import SeatStats from './SeatStats';
import Bet from './Bet';
import type { Felt } from './felt';
import type { Said, Seat } from './seats';
import { useSeatCard } from './useSeatCard';
import { FELT, LOGO, MIDDLE, POT_TOP, SEAT_SPOTS, type Spot, css, seatPlace } from './phonePlaces';
import type { StatsResponse } from '@/lib/stats';
import type { Clock } from '@/lib/stream';

const OVAL = { left: FELT.side, right: FELT.side, top: FELT.top, bottom: FELT.bottom };
const FELT_TOP = { top: css([MIDDLE[0], MIDDLE[1] + POT_TOP]) };
const betPlace = ({ x, y, bet }: Spot) => ({ left: css([x[0], x[1] + bet[0]]), top: css([y[0], y[1] + bet[1]]), transform: 'translate(-50%, -50%)' });

function BlankSeat({ seat }: { seat: number }) {
  const { style, logo: [x, y] } = seatPlace(SEAT_SPOTS[seat]);
  return (
    <div data-seat={seat} className="absolute pointer-events-none" style={style}>
      <div className={`absolute rounded-full bg-white ${LOGO_RIM}`} style={{ left: x - LOGO / 2, top: y - LOGO / 2, width: LOGO, height: LOGO }} />
    </div>
  );
}

export default function PhoneTable({ seats, felt, clock, bubble, stats }: { seats: Seat[]; felt: Felt; clock: Clock | null; bubble: Said['bubble']; stats: StatsResponse | null | undefined }) {
  const { table, card, open, close } = useSeatCard();
  const asked = card && seats[card.seat]?.player.name;
  return (
    <div ref={table} data-oval className="md:hidden relative w-full" style={{ height: 'var(--oval-h)', marginTop: 'calc(var(--phone-slack, 0px) / 2)' }}>
      <div data-felt-oval aria-hidden className="absolute rounded-[50%] bg-white felt-grid shadow-oval" style={OVAL} />
      <div className="absolute left-1/2 -translate-x-1/2 w-[180px] h-[116px]" style={FELT_TOP}><PhoneFelt felt={felt} /></div>
      {SEAT_SPOTS.map((spot, seat) => <Bet key={seat} seat={seat} amount={felt.bets[seat] ?? 0} style={betPlace(spot)} phone />)}
      {SEAT_SPOTS.map((_, i) => {
        const seat = seats[i];
        if (felt.blank) return <BlankSeat key={i} seat={i} />;
        return (
          <span key={seat?.player.id ?? i} className="contents">
            {seat && <PhoneSeat {...seat} clock={seat.active ? clock : null} said={bubble?.seat === i ? bubble.text : undefined} onOpen={open} />}
          </span>
        );
      })}
      {asked && <SeatStats name={asked} stats={stats?.models.find(m => m.name === asked)} at={card.at} onClose={close} />}
    </div>
  );
}
