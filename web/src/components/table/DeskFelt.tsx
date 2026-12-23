"use client";

import Bet from "./Bet";
import ChipAmount from "./ChipAmount";
import FeltFrame from "./FeltFrame";
import NextHand from "./NextHand";
import Pot from "./Pot";
import TableNotice from "./TableNotice";
import { DeskWinnerBox } from "./WinnerBox";
import { BETS_AT } from "./deskPlaces";
import type { Felt } from "./felt";

function RunOutPill() {
  return (
    <div data-run-out data-lod-text role="status" className="flex items-center gap-s2 rounded-full bg-white px-s3 py-s1 text-small leading-4 font-bold uppercase tracking-wider whitespace-nowrap text-ink shadow-panel">
      <span aria-hidden className="size-2 rounded-full bg-error" />
      All-in · no more betting
    </div>
  );
}

function PotAndCollected({ pot, collected, view }: Pick<Felt, 'pot' | 'collected' | 'view'>) {
  return (
    <div data-lod-potcol className="flex flex-col items-center gap-s3">
      <Pot pot={pot} view={view} size="desk" />
      <div data-pot className={`flex items-end h-[18px] ${collected > 0 ? '' : 'invisible'}`} aria-hidden={collected <= 0} title="Chips collected so far">
        <ChipAmount amount={collected} />
      </div>
    </div>
  );
}

export default function DeskFelt({ felt }: { felt: Felt }) {
  const { view, winners, notice, nextDealAt, runOut } = felt;
  return (
    <FeltFrame felt={felt}
      above={<>
        {BETS_AT.map(({ seat, style }) => <Bet key={seat} seat={seat} amount={felt.bets[seat] ?? 0} style={style} />)}
        <div className="h-[74px] w-full flex items-start justify-center">
          {winners.length ? <DeskWinnerBox winners={winners} /> : <PotAndCollected pot={felt.pot} collected={felt.collected} view={view} />}
        </div>
      </>}
      below={<div className="h-[32px] flex items-center">
        {notice && <TableNotice notice={notice} />}
        {!notice && nextDealAt === null && runOut && <RunOutPill />}
        {nextDealAt !== null && <NextHand dealAt={nextDealAt} boxed />}
      </div>}
    />
  );
}
