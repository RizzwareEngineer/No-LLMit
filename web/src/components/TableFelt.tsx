"use client";

import { type CSSProperties } from "react";
import Board from "@/components/table/Board";
import { DeskBet } from "@/components/table/Bet";
import ButtonDraw from "@/components/table/ButtonDraw";
import ChipAmount from "@/components/table/ChipAmount";
import Deck from "@/components/table/Deck";
import NextHand from "@/components/table/NextHand";
import Pot from "@/components/table/Pot";
import { DeskNotice } from "@/components/table/TableNotice";
import { DeskWinnerBox } from "@/components/table/WinnerBox";
import { BETS_AT } from "@/components/table/deskPlaces";
import type { Felt } from "@/components/table/felt";
import { useFirstFillIn } from "@/components/table/useFirstFillIn";
import { useNewCards } from "@/components/table/useNewCards";
import { SHADOW, TEXT } from "@/lib/tokens";

export const GRID: CSSProperties = {
  backgroundImage: 'linear-gradient(to right, rgba(0,0,0,0.03) 1px, transparent 1px), linear-gradient(to bottom, rgba(0,0,0,0.03) 1px, transparent 1px)',
  backgroundSize: '20px 20px',
};

function RunOutPill() {
  return (
    <div data-run-out data-lod-text role="status" className="flex items-center gap-s2 rounded-full bg-white px-s3 py-s1 text-small leading-4 font-bold uppercase tracking-wider whitespace-nowrap"
      style={{ color: TEXT, boxShadow: SHADOW }}>
      <span aria-hidden className="size-2 rounded-full" style={{ background: 'rgb(235, 87, 87)' }} />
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
  const { view, blank, winners, cards, draw, deck, notice, nextDealAt, runOut } = felt;
  const ref = useFirstFillIn<HTMLDivElement>(felt.fillIn, !blank);
  const drawn = draw?.cards.map(c => c.card) ?? [];
  const rises = useNewCards(view, blank, [...cards, ...drawn]);
  return (
    <div ref={ref} data-felt className={`relative flex flex-col items-center w-full h-full justify-center gap-s3 pt-[44px] pb-s3 ${blank ? '[&>*]:invisible' : ''}`} style={GRID}>
      {BETS_AT.map(({ seat, style }) => <DeskBet key={seat} seat={seat} amount={felt.bets[seat] ?? 0} style={style} />)}
      <div className="h-[74px] w-full flex items-start justify-center">
        {winners.length ? <DeskWinnerBox winners={winners} /> : <PotAndCollected pot={felt.pot} collected={felt.collected} view={view} />}
      </div>
      <div data-felt-cards className="flex items-center gap-s2 min-h-[70px]">
        {draw && drawn.length ? <ButtonDraw draw={draw} rises={rises} size="desk" />
          : deck ? <Deck phase={deck} size="desk" />
          : <Board cards={cards} deal={felt.deal} rises={rises} size="desk" />}
      </div>
      <div className="h-[32px] flex items-center">
        {notice && <DeskNotice notice={notice} />}
        {!notice && nextDealAt === null && runOut && <RunOutPill />}
        {nextDealAt !== null && <NextHand dealAt={nextDealAt} boxed />}
      </div>
    </div>
  );
}
