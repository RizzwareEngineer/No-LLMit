"use client";

import Board from "@/components/table/Board";
import ButtonDraw from "@/components/table/ButtonDraw";
import Deck from "@/components/table/Deck";
import NextHand from "@/components/table/NextHand";
import Pot from "@/components/table/Pot";
import { PhoneNotice } from "@/components/table/TableNotice";
import { PhoneWinnerBox } from "@/components/table/WinnerBox";
import type { Felt } from "@/components/table/felt";
import { useFirstFillIn } from "@/components/table/useFirstFillIn";
import { useNewCards } from "@/components/table/useNewCards";
import { DECK } from "@/lib/phoneTable";
import { TEXT } from "@/lib/tokens";

export default function PhoneFelt({ felt }: { felt: Felt }) {
  const { view, blank, winners, cards, draw, deck, notice, nextDealAt, runOut } = felt;
  const ref = useFirstFillIn<HTMLDivElement>(felt.fillIn, !blank);
  const drawn = draw?.cards.map(c => c.card) ?? [];
  const rises = useNewCards(view, blank, [...cards, ...drawn]);
  return (
    <div ref={ref} data-felt className={`relative flex flex-col items-center w-full h-full justify-start ${blank ? '[&>*]:invisible' : ''}`}>
      <div className="h-[30px] w-full flex items-start justify-center">
        {winners.length ? <PhoneWinnerBox winners={winners} /> : <div data-pot data-lod-potcol className="flex flex-col items-center"><Pot pot={felt.pot} view={view} size="phone" /></div>}
      </div>
      <div data-felt-cards className="flex items-center relative z-10 mt-s1 h-[42px] gap-s1">
        {notice ? <PhoneNotice notice={notice} />
          : draw && drawn.length ? <ButtonDraw draw={draw} rises={rises} size="phone" />
          : deck ? <div className="relative" style={{ top: DECK.top + 2, width: DECK.w, height: DECK.h }}><Deck phase={deck} size="phone" /></div>
          : <Board cards={cards} deal={felt.deal} rises={rises} size="phone" />}
      </div>
      <div className="h-[36px] mt-s1 flex flex-col items-center text-small leading-[18px] whitespace-nowrap" style={{ color: TEXT }}>
        {winners[0]?.handDesc && <span className="max-w-[240px] truncate text-(--win)">{winners[0].handDesc}</span>}
        {nextDealAt !== null && <NextHand dealAt={nextDealAt} />}
        {nextDealAt === null && runOut && <span data-run-out className="max-w-[136px] whitespace-normal text-center font-bold uppercase tracking-wider text-small leading-[14px]">All-in · no more betting</span>}
      </div>
    </div>
  );
}
