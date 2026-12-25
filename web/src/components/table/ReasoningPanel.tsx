'use client';

import { useRef, useState } from 'react';
import LLMLogo from '@/components/LLMLogo';
import TypewriterText from './TypewriterText';
import { type SpokenMove, spokenMove } from './reasoning';
import { clockColor, useClockDraw } from './useSecondsDraw';
import { useBigBlind } from '@/lib/amounts';
import { formatAmount } from '@/lib/format';
import { useFillIn } from '@/lib/boxes';
import { CAPTION_H, REASON_H } from '@/lib/stageFit';
import type { Clock, DisplayState } from '@/lib/stream';

interface ReasoningPanelProps {
  displayState: DisplayState | null;
  clock: Clock | null;
  blank?: boolean;
  street?: string;
  turnKey: string;
  whole?: boolean;
  mark?: React.ReactNode;
  pace?: number;
}

const STAGE: Record<string, string> = { preflop: 'Preflop', flop: 'Flop', turn: 'Turn', river: 'River', complete: 'Hand over' };
const stageOf = (street: string | undefined) => (street ? STAGE[street] || 'Next action' : '');
const reasonSize = ({ length }: string) => (length < 100 ? 'text-body leading-5' : length < 200 ? 'text-small leading-4' : 'text-small');

function ShotClock({ clock }: { clock: Clock | null }) {
  const ref = useRef<HTMLSpanElement>(null);
  useClockDraw(clock, seconds => {
    if (!ref.current || seconds === null) return;
    ref.current.textContent = `${seconds}s`;
    ref.current.style.color = clockColor(seconds);
  });
  return (
    <div className={`flex items-center gap-s1 mt-s1 ${clock ? '' : 'invisible'}`}>
      <span ref={ref} className="h-7 text-title leading-7 font-bold tabular-nums" />
    </div>
  );
}

function Thinking() {
  return (
    <div className="text-body leading-5 italic flex items-center gap-s2 text-muted">
      <span className="inline-block w-2 h-2 rounded-full animate-pulse bg-muted" />
      Thinking…
    </div>
  );
}

function MoveLine({ move: { label, amount }, mark }: { move: SpokenMove; mark: React.ReactNode }) {
  const bb = useBigBlind();
  return (
    <div className="flex flex-wrap items-center gap-x-s2 mb-s1 leading-[16.5px]">
      <span className="caps">Reasoning</span>
      <span className="flex flex-row items-center gap-s1">
        <span className="text-small uppercase font-bold tracking-wider text-ink">{label}</span>
        {amount !== null && <span data-chips={amount} className="text-small tabular-nums whitespace-nowrap text-muted">{formatAmount(amount, bb)}</span>}
      </span>
      {mark}
    </div>
  );
}

export default function ReasoningPanel({ displayState, clock, blank = false, street, turnKey, whole = false, mark, pace }: ReasoningPanelProps) {
  const ref = useRef<HTMLDivElement>(null);
  useFillIn(ref, !blank);
  const move = spokenMove(displayState, useBigBlind()), playerName = displayState?.playerName || stageOf(street);
  return (
    <div ref={ref} data-reasoning-panel className={`relative bg-white rounded overflow-hidden ${blank ? '[&>*]:invisible' : ''} shadow-panel`} style={{ height: REASON_H }}>
      <p className="sr-only" aria-live="polite">{move?.sentence}</p>
      <div className="flex h-full">
        <div className={`w-[200px] shrink-0 flex flex-col items-center justify-center border-r border-line ${displayState ? 'bg-accent/6' : 'bg-ink/2'}`}>
          <div className="flex items-center justify-center gap-s2 w-full px-s2">
            {displayState && <LLMLogo model={playerName} size={18} />}
            <span data-actor className="text-body leading-5 font-bold truncate text-ink">{playerName}</span>
          </div>
          <ShotClock clock={displayState && displayState.phase !== 'revealed' ? clock : null} />
        </div>
        <div className="flex-1 flex flex-col justify-center px-s4 min-w-0">
          {displayState?.phase === 'thinking' && <Thinking />}
          {move && <MoveLine move={move} mark={mark} />}
          {move?.reason && (
            <p data-reason className={`${reasonSize(move.reason)} italic line-clamp-3 leading-snug text-ink`}>
              <TypewriterText key={`${turnKey}|${move.reason}`} text={move.reason} turn={turnKey} whole={whole} pace={pace} />
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

const FADES_OUT = { maskImage: 'linear-gradient(black, black) top / 100% calc(100% - 18px) no-repeat, linear-gradient(to right, black 55%, transparent) bottom / 100% 18px no-repeat' };

function CaptionHead({ playerName, move, mark }: { playerName: string | undefined; move: SpokenMove | null; mark: React.ReactNode }) {
  const bb = useBigBlind();
  return (
    <span className="flex items-center gap-s2 h-5 text-body whitespace-nowrap min-w-0">
      {playerName !== undefined && <LLMLogo model={playerName} size={16} />}
      <span data-lcp="caption-name" className="font-bold truncate">{playerName ?? 'Waiting for the next action…'}</span>
      {move && (
        <span className="flex items-center gap-s1 shrink-0 text-small">
          <span className="uppercase font-bold tracking-wider">{move.label}</span>
          {move.amount !== null && <span data-chips={move.amount} className="tabular-nums text-muted">{formatAmount(move.amount, bb)}</span>}
        </span>
      )}
      {mark}
    </span>
  );
}

export function Caption({ displayState, blank = false, turnKey, mark, pace }: Pick<ReasoningPanelProps, 'displayState' | 'blank' | 'turnKey' | 'mark' | 'pace'>) {
  const ref = useRef<HTMLButtonElement>(null);
  useFillIn(ref, !blank);
  const [open, setOpen] = useState<string | null>(null);
  const move = spokenMove(displayState, useBigBlind()), reason = move?.reason ?? '', key = `${turnKey}|${reason}`;
  const expanded = !!reason && open === key;
  return (
    <button
      ref={ref}
      type="button"
      data-caption
      data-lcp="caption"
      onClick={() => reason && setOpen(expanded ? null : key)}
      aria-expanded={reason ? expanded : undefined}
      className={`w-full text-left bg-white rounded px-s4 py-s2 ${blank ? '[&>*]:invisible' : ''} shadow-panel! text-ink`}
      style={{ minHeight: CAPTION_H }}
    >
      <span className="sr-only" aria-live="polite">{move?.sentence}</span>
      <CaptionHead playerName={displayState?.playerName} move={move} mark={mark} />
      <span data-lcp="caption-reason" className={`block mt-s1 text-body leading-[18px] italic ${expanded ? '' : 'line-clamp-2'}`} style={!expanded && reason.length > 70 ? FADES_OUT : undefined}>
        {displayState?.phase === 'thinking' ? <span className="text-muted">Thinking…</span> : reason ? <TypewriterText key={key} text={reason} turn={turnKey} pace={pace} /> : null}
      </span>
    </button>
  );
}
