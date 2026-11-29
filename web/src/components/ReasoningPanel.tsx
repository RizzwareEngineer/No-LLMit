"use client";

import { useRef, useState } from "react";
import LLMLogo from "@/components/LLMLogo";
import TypewriterText from "@/components/TypewriterText";
import { formatAmount, useBigBlind } from "@/lib/amounts";
import { MUTED, BLUE } from "@/lib/stats";
import { arrivedClock, clockMs, type Clock, type DisplayState } from "@/lib/stream";
import { useSecondsDraw } from "@/hooks/useSecondsDraw";
import { useFillIn } from "@/lib/boxes";

interface ReasoningPanelProps {
  displayState: DisplayState | null;
  clock: Clock | null; // the shot clock; null: no clock
  blank?: boolean; // no table state yet: the bar at its size with nothing in it
  street?: string; // the hand's street, named in the name cell between turns
  turnKey: string; // the turn on screen (hand number and turn), so the typing resumes only for the same turn
  whole?: boolean; // the reason on show arrived before the view changed to this table (page.tsx): drawn whole, not typed
}

const STAGE: Record<string, string> = { preflop: 'Preflop', flop: 'Flop', turn: 'Turn', river: 'River', complete: 'Hand over' };

export default function ReasoningPanel({
  displayState,
  clock,
  blank = false,
  street,
  turnKey,
  whole = false,
}: ReasoningPanelProps) {
  const bb = useBigBlind(); // the action's amount follows the Chips/BB switch; the model's own words stay as written
  const ref = useRef<HTMLDivElement>(null);
  useFillIn(ref, !blank);

  const phase = displayState?.phase;
  // Between turns the name cell says where the hand is (never a bare dash, which read as a broken placeholder).
  const playerName = displayState?.playerName || STAGE[street ?? ''] || 'Next action';
  const reason = displayState?.reason;
  const action = displayState?.action;
  const amount = displayState?.amount || 0;
  const isIdle = !displayState;
  const isThinking = phase === 'thinking';
  const isReasoning = phase === 'reasoning';
  const isRevealed = phase === 'revealed';
  const showReason = isReasoning || isRevealed;
  const showShotClock = (isThinking || isReasoning) && clock !== null; // Hide after action is revealed
  // Its seconds, drawn on each whole-second edge (useSecondsDraw); red for the last 5 s.
  const clockRef = useRef<HTMLSpanElement>(null);
  useSecondsDraw(showShotClock && clock ? now => clockMs(arrivedClock(clock), now) : null, s => {
    const e = clockRef.current;
    if (!e || s === null) return;
    e.textContent = `${s}s`;
    e.style.color = s <= 5 ? 'rgb(235, 87, 87)' : BLUE;
  }, () => !!clock && arrivedClock(clock).running);

  // Dynamic font size based on reason length
  const getReasonFontSize = (text: string | null | undefined) => {
    if (!text) return 'text-body leading-5';
    const len = text.length;
    if (len < 100) return 'text-body leading-5';
    if (len < 200) return 'text-small leading-4';
    return 'text-fine';
  };
  const reasonFontSize = getReasonFontSize(reason);
  // Full text for screen readers, announced once per action (not the typewriter partials)
  const spokenAction = action ? `${action.toLowerCase().replace('_', '-')}${amount > 0 ? ` ${formatAmount(amount, bb)}` : ''}` : '';
  const announcement = showReason && action ? `${playerName}: ${spokenAction}.${reason ? ` ${reason}` : ''}` : '';

  return (
    <div 
      ref={ref}
      className={`relative bg-white h-[100px] rounded overflow-hidden ${blank ? '[&>*]:invisible' : ''}`}
      style={{ boxShadow: 'rgba(15, 15, 15, 0.1) 0px 0px 0px 1px, rgba(15, 15, 15, 0.1) 0px 2px 4px' }}
    >
      <p className="sr-only" aria-live="polite">{announcement}</p>
      <div className="flex h-full">
        {/* Left section - Player name + countdown */}
        <div 
          className={`w-[200px] shrink-0 flex flex-col items-center justify-center border-r border-notion`}
          style={{ 
            background: !isIdle ? 'rgba(35, 131, 226, 0.06)' :
                        'rgba(55, 53, 47, 0.02)'
          }}
        >
          <div className="flex items-center justify-center gap-2 w-full px-2">
            {!isIdle && <LLMLogo model={playerName} size={18} />}
            <span data-actor className="text-body leading-5 font-bold truncate" style={{ color: 'rgb(55, 53, 47)' }}>{playerName}</span>
          </div>
          
          {/* Shot clock countdown - visible during thinking and reasoning only. Its line is always
              reserved, so the name does not jump when the clock goes. */}
          {(
            <div className={`flex items-center gap-1 mt-1 ${showShotClock ? '' : 'invisible'}`}>
              <span ref={clockRef} data-clock className="h-7 text-title leading-7 font-bold tabular-nums" />
            </div>
          )}
        </div>

        {/* Right section - Thinking or Reasoning text */}
        <div className="flex-1 flex flex-col justify-center px-4 min-w-0">
          {isThinking && (
            <div className="text-body leading-5 italic flex items-center gap-2" style={{ color: MUTED }}>
              <span className="inline-block w-2 h-2 rounded-full animate-pulse" style={{ background: MUTED }} />
              Thinking…
            </div>
          )}
          
          {/* The action shows even when the model gave no reason (an answer with only ACTION and AMOUNT, or the engine's fallback). */}
          {showReason && action && (
            <>
              {/* Reasoning label with action. A narrow phone puts the action (in big blinds, longer) under the label
                  rather than cutting it off. */}
              <div className="flex flex-wrap items-center gap-x-2 mb-1">
                <span className="text-fine uppercase tracking-wider" style={{ color: BLUE }}>Reasoning</span>
                {action && (
                  // The same look as the action on each seat: mono, uppercase, bold, the amount muted.
                  <span className="flex flex-row items-center gap-1">
                    <span className="text-fine uppercase font-bold tracking-wider" style={{ color: 'rgb(55, 53, 47)' }}>{action.replace('_', '-')}</span>
                    {amount > 0 && action !== 'FOLD' && action !== 'CHECK' && (
                      <span data-chips={amount} className="text-fine tabular-nums whitespace-nowrap" style={{ color: MUTED }}>{formatAmount(amount, bb)}</span>
                    )}
                  </span>
                )}
              </div>
              {reason && (
                <p className={`${reasonFontSize} italic line-clamp-3 leading-snug`} style={{ color: 'rgb(55, 53, 47)' }}>
                  <TypewriterText key={`${turnKey}|${reason}`} text={reason} turn={turnKey} whole={whole} />
                </p>
              )}
            </>
          )}
          
          {isIdle && (
            <div className="text-body italic" style={{ color: MUTED }}>
              Waiting for next action…
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// Phones: the caption under the table (page.tsx), in place of the bar above. The model on the clock and what it is doing,
// then its reasoning typing out on two lines, the second fading out where a longer text is cut; a tap shows it all (a new
// reason folds it again). It is always there: "Waiting for the next action" between turns.
export function Caption({ displayState, blank = false, turnKey }: { displayState: DisplayState | null; blank?: boolean; turnKey: string }) {
  const bb = useBigBlind();
  const ref = useRef<HTMLButtonElement>(null);
  useFillIn(ref, !blank);
  const [open, setOpen] = useState<string | null>(null);
  const d = displayState, shown = d && d.phase !== 'thinking';
  const reason = shown ? d.reason?.trim() || null : null;
  const action = shown ? d.action : null, amount = d?.amount ?? 0;
  const expanded = !!reason && open === `${turnKey}|${reason}`;
  const said = action ? `${action.toLowerCase().replace('_', '-')}${amount > 0 ? ` ${formatAmount(amount, bb)}` : ''}` : '';
  return (
    <button
      ref={ref}
      type="button"
      data-caption
      data-lcp="caption"
      onClick={() => reason && setOpen(expanded ? null : `${turnKey}|${reason}`)}
      aria-expanded={reason ? expanded : undefined}
      className={`w-full min-h-[76px] text-left bg-white rounded px-3 py-2 ${blank ? '[&>*]:invisible' : ''}`}
      style={{ boxShadow: 'rgba(15, 15, 15, 0.1) 0px 0px 0px 1px, rgba(15, 15, 15, 0.1) 0px 2px 4px', color: 'rgb(55, 53, 47)' }}
    >
      <span className="sr-only" aria-live="polite">{shown && action ? `${d.playerName}: ${said}.${reason ? ` ${reason}` : ''}` : ''}</span>
      <span className="flex items-center gap-1.5 h-5 text-body whitespace-nowrap min-w-0">
        {d ? <LLMLogo model={d.playerName} size={16} /> : null}
        <span data-lcp="caption-name" className="font-bold truncate">{d ? d.playerName : 'Waiting for the next action…'}</span>
        {action && (
          <span className="flex items-center gap-1 shrink-0 text-small">
            <span className="uppercase font-bold tracking-wider">{action.replace('_', '-')}</span>
            {amount > 0 && action !== 'FOLD' && action !== 'CHECK' && <span data-chips={amount} className="tabular-nums" style={{ color: MUTED }}>{formatAmount(amount, bb)}</span>}
          </span>
        )}
      </span>
      {/* The second line fades out at its end when a long reason is cut (the mask's bottom line). */}
      <span
        data-lcp="caption-reason"
        className={`block mt-1 text-body leading-[18px] italic ${expanded ? '' : 'line-clamp-2'}`}
        style={!expanded && reason && reason.length > 70 ? { maskImage: 'linear-gradient(#000, #000) top / 100% calc(100% - 18px) no-repeat, linear-gradient(to right, #000 55%, transparent) bottom / 100% 18px no-repeat' } : undefined}
      >
        {d?.phase === 'thinking' ? <span style={{ color: MUTED }}>Thinking…</span> : reason ? <TypewriterText key={`${turnKey}|${reason}`} text={reason} turn={turnKey} /> : null}
      </span>
    </button>
  );
}
