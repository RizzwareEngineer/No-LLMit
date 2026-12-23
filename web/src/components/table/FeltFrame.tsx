"use client";

import type { ReactNode } from "react";
import Board from "./Board";
import ButtonDraw from "./ButtonDraw";
import Deck from "./Deck";
import TableNotice from "./TableNotice";
import type { Felt } from "./felt";
import { useFirstFillIn } from "./useFirstFillIn";
import { useNewCards } from "./useNewCards";

const LOOK = {
  phone: { felt: 'justify-start', cards: 'relative z-10 mt-s1 h-[42px] gap-s1' },
  desk: { felt: 'felt-grid justify-center gap-s3 pt-[calc(var(--spacing-s8)+var(--spacing-s3))] pb-s3', cards: 'gap-s2 min-h-[70px]' },
} as const;

export default function FeltFrame({ felt, phone = false, above, below }: { felt: Felt; phone?: boolean; above: ReactNode; below: ReactNode }) {
  const { view, blank, cards, draw, deck, notice } = felt, size = phone ? 'phone' : 'desk', look = LOOK[size];
  const ref = useFirstFillIn<HTMLDivElement>(felt.fillIn, !blank);
  const rises = useNewCards(view, blank, [...cards, ...(draw?.cards.map(c => c.card) ?? [])]);
  return (
    <div ref={ref} data-felt className={`relative flex flex-col items-center w-full h-full ${look.felt} ${blank ? '[&>*]:invisible' : ''}`}>
      {above}
      <div data-felt-cards className={`flex items-center ${look.cards}`}>
        {phone && notice ? <TableNotice notice={notice} phone />
          : draw?.cards.length ? <ButtonDraw draw={draw} rises={rises} size={size} />
          : deck ? <div className={phone ? 'relative top-s1' : ''}><Deck phase={deck} size={size} /></div>
          : <Board cards={cards} deal={felt.deal} rises={rises} size={size} />}
      </div>
      {below}
    </div>
  );
}
