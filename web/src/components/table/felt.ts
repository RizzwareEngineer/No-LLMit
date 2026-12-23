import type { PlayerStatePayload, TableNoticePayload } from "@/lib/contract";
import type { BoardFrame } from "./boardDeal";
import type { ButtonDetermination } from "@/lib/stream";
import type { DeckPhase } from "./flights";
import { formatDuration, formatLocalTime } from "@/lib/time";

export type Win = { amount: number; handDesc: string };
export type Winner = Win & { name: string };

export type Felt = {
  view: string | null | undefined;
  blank: boolean;
  fillIn: boolean;
  pot: number;
  collected: number;
  bets: number[];
  winners: Winner[];
  cards: string[];
  deal: BoardFrame | undefined;
  deck: DeckPhase | null;
  draw: ButtonDetermination | null;
  notice: TableNoticePayload | null;
  nextDealAt: number | null;
  runOut: boolean;
};

export const winnersOf = (players: readonly Pick<PlayerStatePayload, 'name'>[], wins: Record<number, Win>): Winner[] => Object.entries(wins)
  .map(([seat, win]) => ({ ...win, name: players[Number(seat)]?.name || `Player ${seat}` }))
  .sort((a, b) => b.amount - a.amount);

export const collectedOf = (pot: number, bets: readonly number[]) => Math.max(0, pot - bets.reduce((sum, bet) => sum + bet, 0));

export function noticeWords({ kind, message, reopensAt }: TableNoticePayload, now: number) {
  const headline = kind === 'closed' ? 'Table closed.' : message;
  if (!reopensAt) return { headline, detail: headline === message ? '' : message };
  const reopens = new Date(reopensAt);
  return { headline, detail: `Reopens at ${formatLocalTime(reopens)} your time (in ${formatDuration(reopens.getTime() - now)}).` };
}
