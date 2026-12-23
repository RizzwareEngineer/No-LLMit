"use client";

import FeltFrame from "./FeltFrame";
import NextHand from "./NextHand";
import Pot from "./Pot";
import { PhoneWinnerBox } from "./WinnerBox";
import type { Felt } from "./felt";

export default function PhoneFelt({ felt }: { felt: Felt }) {
  const { view, winners, nextDealAt, runOut } = felt;
  return (
    <FeltFrame felt={felt} phone
      above={<div className="h-[30px] w-full flex items-start justify-center">
        {winners.length ? <PhoneWinnerBox winners={winners} /> : <div data-pot data-lod-potcol className="flex flex-col items-center"><Pot pot={felt.pot} view={view} size="phone" /></div>}
      </div>}
      below={<div className="h-[36px] mt-s1 flex flex-col items-center text-small leading-[18px] whitespace-nowrap text-ink">
        {winners[0]?.handDesc && <span className="max-w-[240px] truncate text-win">{winners[0].handDesc}</span>}
        {nextDealAt !== null && <NextHand dealAt={nextDealAt} />}
        {nextDealAt === null && runOut && <span data-run-out className="max-w-[136px] whitespace-normal text-center font-bold uppercase tracking-wider text-small leading-[14px]">All-in · no more betting</span>}
      </div>}
    />
  );
}
