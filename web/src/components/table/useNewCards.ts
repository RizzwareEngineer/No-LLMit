"use client";

import { useState } from "react";

export function useNewCards(view: string | null | undefined, blank: boolean, cards: string[]) {
  const [there, setThere] = useState({ view, blank, cards: new Set(cards) });
  if (view !== there.view || blank !== there.blank) setThere({ view, blank, cards: new Set(cards) });
  else if (there.cards.size && !cards.length) setThere({ view, blank, cards: new Set() });
  return (card: string) => !there.cards.has(card);
}
