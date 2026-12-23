"use client";

import { memo, useRef } from "react";
import { useReducedMotion } from "motion/react";
import TableMotion from "./TableMotion";
import DeskTable from "./DeskTable";
import PhoneTable from "./PhoneTable";
import { type Felt, type Win, collectedOf, winnersOf } from "./felt";
import { seatsOf } from "./seats";
import { useBoardDeal } from "./useBoardDeal";
import { useDeck } from "./useDeck";
import { useHand } from "./useHand";
import { useSaid } from "./useSaid";
import type { PlayerStatePayload, TableNoticePayload } from "@/lib/contract";
import { useLayout } from "@/lib/layout";
import type { ModelStats } from "@/lib/stats";
import type { ButtonDetermination, Clock, DisplayState } from "@/lib/stream";
import type { Surface } from "./flights";

export interface PokerTableProps {
  players: PlayerStatePayload[];
  currentPlayerIdx: number;
  communityCards: string[];
  pot: number;
  winnersByIdx: Record<number, Win>;
  nextDealAt: number | null;
  thinkingPlayerIdx: number | undefined;
  buttonDetermination: ButtonDetermination | null;
  notice: TableNoticePayload | null;
  street: string;
  handNumber: number;
  stats?: Record<string, ModelStats>;
  display: DisplayState | null;
  clock: Clock | null;
  lod?: 'far' | 'morph';
  still?: boolean;
  view?: string | null;
  surface?: Surface;
  epoch?: number;
  runOut: boolean;
}

export default memo(PokerTable);

function PokerTable({
  players, currentPlayerIdx, communityCards: cards, pot, winnersByIdx, nextDealAt, thinkingPlayerIdx, buttonDetermination, notice, street, handNumber, display, clock, runOut: noMoreBets,
  stats, lod, view, still = false, surface = 'table', epoch = 0,
}: PokerTableProps) {
  const anchor = useRef<HTMLSpanElement>(null);
  const layout = useLayout(), reduce = !!useReducedMotion();
  const blank = players.length === 0, moves = !blank && !still, ended = street === 'complete', runOut = noMoreBets && !ended;
  const hand = useHand({ view, epoch, number: handNumber, players, still });
  const [deck, onDeck] = useDeck({ view, epoch, hand: handNumber, ended, reduce });
  const { dealing, ...deal } = useBoardDeal(cards, `${view ?? ''}#${epoch}#${handNumber}`, { animate: moves && !reduce, ended }, anchor);
  const bubble = useSaid(display, handNumber);

  const bets = players.map(p => p.currentBet);
  const seats = seatsOf({ players, currentPlayerIdx, winnersByIdx, buttonDetermination, ended, runOut, dealing }, hand);
  const felt: Felt = {
    view, blank, fillIn: hand.fillIn, pot, collected: collectedOf(pot, bets), bets, winners: winnersOf(players, winnersByIdx), cards,
    deal: moves ? deal : undefined, deck: notice ? null : deck, draw: buttonDetermination, notice, nextDealAt: notice ? null : nextDealAt, runOut,
  };
  return (
    <>
      <span ref={anchor} hidden />
      {moves && <TableMotion now={{ view, epoch, hand: handNumber, players, winners: Object.keys(winnersByIdx).map(Number) }} pause={{ ended, dealAt: nextDealAt, notice: !!notice, surface }} anchor={anchor} onDeck={onDeck} />}
      {layout !== 'desk' && <PhoneTable seats={seats} felt={felt} clock={clock} bubble={bubble} stats={stats} />}
      {layout !== 'phone' && <DeskTable seats={seats} felt={felt} thinking={thinkingPlayerIdx} lod={lod} />}
    </>
  );
}
