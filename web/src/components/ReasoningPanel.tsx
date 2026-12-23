"use client";

import { useRef, useState } from "react";
import LLMLogo from "@/components/LLMLogo";
import TypewriterText from "@/components/TypewriterText";
import { type SpokenMove, spokenMove } from "@/components/table/reasoning";
import { clockColor, useClockDraw } from "@/hooks/useSecondsDraw";
import { formatAmount, useBigBlind } from "@/lib/amounts";
import { useFillIn } from "@/lib/boxes";
import type { Clock, DisplayState } from "@/lib/stream";
import { MUTED, SHADOW, TEXT } from "@/lib/tokens";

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
    <div className="text-body leading-5 italic flex items-center gap-s2" style={{ color: MUTED }}>
      <span className="inline-block w-2 h-2 rounded-full animate-pulse" style={{ background: MUTED }} />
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
        <span className="text-small uppercase font-bold tracking-wider" style={{ color: TEXT }}>{label}</span>
        {amount !== null && <span data-chips={amount} className="text-small tabular-nums whitespace-nowrap" style={{ color: MUTED }}>{formatAmount(amount, bb)}</span>}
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
    <div ref={ref} data-reasoning-panel className={`relative bg-white h-[100px] rounded overflow-hidden ${blank ? '[&>*]:invisible' : ''}`} style={{ boxShadow: SHADOW }}>
      <p className="sr-only" aria-live="polite">{move?.sentence}</p>
      <div className="flex h-full">
        <div className="w-[200px] shrink-0 flex flex-col items-center justify-center border-r border-notion" style={{ background: displayState ? 'rgba(35, 131, 226, 0.06)' : 'rgba(55, 53, 47, 0.02)' }}>
          <div className="flex items-center justify-center gap-s2 w-full px-s2">
            {displayState && <LLMLogo model={playerName} size={18} />}
            <span data-actor className="text-body leading-5 font-bold truncate" style={{ color: TEXT }}>{playerName}</span>
          </div>
          <ShotClock clock={displayState && displayState.phase !== 'revealed' ? clock : null} />
        </div>
        <div className="flex-1 flex flex-col justify-center px-s4 min-w-0">
          {displayState?.phase === 'thinking' && <Thinking />}
          {move && <MoveLine move={move} mark={mark} />}
          {move?.reason && (
            <p data-reason className={`${reasonSize(move.reason)} italic line-clamp-3 leading-snug`} style={{ color: TEXT }}>
              <TypewriterText key={`${turnKey}|${move.reason}`} text={move.reason} turn={turnKey} whole={whole} pace={pace} />
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

const FADES_OUT = { maskImage: 'linear-gradient(#000, #000) top / 100% calc(100% - 18px) no-repeat, linear-gradient(to right, #000 55%, transparent) bottom / 100% 18px no-repeat' };

function CaptionHead({ playerName, move, mark }: { playerName: string | undefined; move: SpokenMove | null; mark: React.ReactNode }) {
  const bb = useBigBlind();
  return (
    <span className="flex items-center gap-s2 h-5 text-body whitespace-nowrap min-w-0">
      {playerName !== undefined && <LLMLogo model={playerName} size={16} />}
      <span data-lcp="caption-name" className="font-bold truncate">{playerName ?? 'Waiting for the next action…'}</span>
      {move && (
        <span className="flex items-center gap-s1 shrink-0 text-small">
          <span className="uppercase font-bold tracking-wider">{move.label}</span>
          {move.amount !== null && <span data-chips={move.amount} className="tabular-nums" style={{ color: MUTED }}>{formatAmount(move.amount, bb)}</span>}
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
      className={`w-full min-h-[76px] text-left bg-white rounded px-s4 py-s2 ${blank ? '[&>*]:invisible' : ''}`}
      style={{ boxShadow: SHADOW, color: TEXT }}
    >
      <span className="sr-only" aria-live="polite">{move?.sentence}</span>
      <CaptionHead playerName={displayState?.playerName} move={move} mark={mark} />
      <span data-lcp="caption-reason" className={`block mt-s1 text-body leading-[18px] italic ${expanded ? '' : 'line-clamp-2'}`} style={!expanded && reason.length > 70 ? FADES_OUT : undefined}>
        {displayState?.phase === 'thinking' ? <span style={{ color: MUTED }}>Thinking…</span> : reason ? <TypewriterText key={key} text={reason} turn={turnKey} pace={pace} /> : null}
      </span>
    </button>
  );
}
