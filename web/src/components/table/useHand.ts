"use client";

import { useMemo, useState } from "react";
import { useReducedMotion } from "motion/react";
import type { PlayerState } from "@/lib/api";
import { useLayout } from "@/lib/layout";
import { broughtIn, cardsLandAt, isDealt, shownAfter } from "@/lib/tableMotion";
import type { Hand } from "@/components/table/seats";

export function useHand({ view, epoch, number, players, still }: { view: string | null | undefined; epoch: number; number: number; players: PlayerState[]; still: boolean }): Hand {
  const reduce = useReducedMotion(), layout = useLayout();
  const [was, setShown] = useState({ layout, view, epoch, hand: 0, firstHand: 0 });
  const shown = shownAfter(was, { layout, view, epoch, hand: number }, players.length);
  if (shown !== was) setShown(shown);
  const dealt = !reduce && !still && isDealt(shown, number), fillIn = !broughtIn(shown, number);
  return useMemo(() => ({ number, fillIn, cardsLandAt: dealt ? cardsLandAt(players) : undefined }), [number, fillIn, dealt, players]);
}
