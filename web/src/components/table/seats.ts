import type { PlayerStatePayload } from '@/lib/contract';
import type { ButtonDetermination, DisplayState } from '@/lib/stream';
import { SAY, carriesAmount } from '@/lib/actions';
import { formatAmount } from '@/lib/format';
import type { Win } from './felt';
import { turnKey } from './reasoning';

export type Hand = { number: number; fillIn: boolean; cardsLandAt: number[][] | undefined };
export type Seat = { seat: number; player: PlayerStatePayload; position: string; active: boolean; allIn: boolean; chance: number | null | undefined; win: Win | undefined; hand: Hand };

type TableNow = {
  players: readonly PlayerStatePayload[];
  currentPlayerIdx: number;
  winnersByIdx: Record<number, Win>;
  buttonDetermination: ButtonDetermination | null;
  ended: boolean;
  runOut: boolean;
  dealing: boolean;
};

export const seatsOf = ({ players, currentPlayerIdx, winnersByIdx, buttonDetermination, ended, runOut, dealing }: TableNow, hand: Hand): Seat[] => players.map((player, seat) => {
  const { status, winChance = null } = player, win = winnersByIdx[seat];
  return {
    seat,
    player,
    position: buttonDetermination ? '' : player.position,
    active: seat === currentPlayerIdx && !ended,
    allIn: status === 'all-in' && !ended,
    chance: !runOut || (status !== 'active' && status !== 'all-in') ? undefined : dealing ? null : winChance,
    win: win?.amount > 0 ? win : undefined,
    hand,
  };
});

export const chanceText = (chance: number | null) => (chance === null ? '—' : `${chance}%`);

const STATUS: Record<string, string> = { folded: 'FOLD', 'all-in': 'ALL-IN' };
export const statusWord = (status: string, thinking: boolean) => STATUS[status] ?? (thinking ? 'THINKING' : 'WAITING');

export type Said = { turn: string; phase: string; bubble: { seat: number; text: string } | null };
export const NOTHING_SAID: Said = { turn: '', phase: '', bubble: null };

export function saidAfter(was: Said, display: DisplayState | null, hand: number, bb: number | null): Said {
  const turn = turnKey(hand, display), phase = display?.phase ?? '';
  if (turn === was.turn && phase === was.phase) return was;
  if (!display?.action || phase !== 'revealed' || was.turn !== turn || was.phase !== 'reasoning') return { ...was, turn, phase };
  const { action, amount, playerIdx } = display;
  const text = `${SAY[action] ?? action}${carriesAmount(action, amount) ? ` ${formatAmount(amount, bb)}` : ''}`;
  return { turn, phase, bubble: { seat: playerIdx, text } };
}
