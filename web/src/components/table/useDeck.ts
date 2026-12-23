"use client";

import { useEffect, useReducer } from "react";
import { type DeckTable, NO_DECK, deckAfter, deckNext, deckOf } from "@/lib/tableMotion";

export function useDeck(table: DeckTable) {
  const [deck, change] = useReducer(deckAfter, NO_DECK);
  useEffect(() => {
    const next = deckNext(deck);
    if (next === Infinity) return;
    const timer = setTimeout(() => change({ kind: 'tick', at: Math.max(next, Date.now()) }), Math.max(0, next - Date.now()));
    return () => clearTimeout(timer);
  }, [deck]);
  return [deckOf(deck, table), change] as const;
}
