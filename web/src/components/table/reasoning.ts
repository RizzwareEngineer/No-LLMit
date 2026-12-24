import { actionLabel, actionWord, carriesAmount } from '@/lib/actions';
import { formatAmount } from '@/lib/format';
import type { DisplayState, TableView } from '@/lib/stream';

export const turnKey = (hand: number, display: DisplayState | null) => (display ? `${hand}:${display.turn}` : '');
export const turnKeyOf = ({ gameState, display }: TableView) => turnKey(gameState?.handNumber ?? 0, display);

export type SpokenMove = { label: string; amount: number | null; reason: string; sentence: string };

export function spokenMove(display: DisplayState | null, bb: number | null): SpokenMove | null {
  if (!display?.action || display.phase === 'thinking') return null;
  const { playerName, action } = display, reason = display.reason?.trim() ?? '';
  const amount = carriesAmount(action, display.amount) ? display.amount : null;
  const move = amount === null ? actionWord(action) : `${actionWord(action)} ${formatAmount(amount, bb)}`;
  return { label: actionLabel(action), amount, reason, sentence: `${playerName}: ${move}.${reason && ` ${reason}`}` };
}

export type ViewReason = { key: string | null; reason: string | null };

export const viewReasonOf = (seen: ViewReason, overviewOn: boolean, stageKey: string | null, animating: boolean, reasonKey: string): ViewReason =>
  overviewOn && stageKey !== seen.key ? { key: stageKey, reason: animating ? reasonKey : null } : seen;

export const reasonWholeOf = (seen: ViewReason, overviewOn: boolean, stageKey: string | null, reasonKey: string) =>
  overviewOn && seen.key === stageKey && !!reasonKey && seen.reason === reasonKey;
