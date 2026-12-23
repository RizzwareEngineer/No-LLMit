"use client";

import Board from "./Board";
import ButtonDraw from "./ButtonDraw";
import Deck from "./Deck";
import NextHand from "./NextHand";
import Pot from "./Pot";
import { PhoneNotice } from "./TableNotice";
import { PhoneWinnerBox } from "./WinnerBox";
import type { Felt } from "./felt";
import { useFirstFillIn } from "./useFirstFillIn";
import { useNewCards } from "./useNewCards";
import { DECK } from "./phonePlaces";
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
