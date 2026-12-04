"use client";

import { useRef, useState } from "react";
import LLMLogo from "@/components/LLMLogo";
import TypewriterText from "@/components/TypewriterText";
import { formatAmount, useBigBlind } from "@/lib/amounts";
import { MUTED, BLUE } from "@/lib/stats";
import { arrivedClock, clockKey, clockMs, type Clock, type DisplayState } from "@/lib/stream";
import { useSecondsDraw } from "@/hooks/useSecondsDraw";
import { useFillIn } from "@/lib/boxes";

interface ReasoningPanelProps {
  displayState: DisplayState | null;
  clock: Clock | null;
  blank?: boolean;
  street?: string;
  turnKey: string;
  whole?: boolean;
  bare?: boolean;
  mark?: React.ReactNode;
  pace?: number;
}

const STAGE: Record<string, string> = { preflop: 'Preflop', flop: 'Flop', turn: 'Turn', river: 'River', complete: 'Hand over' };

export default function ReasoningPanel({
  displayState,
  clock,
  blank = false,
  street,
  turnKey,
  whole = false,
  bare = false,
  mark,
  pace,
}: ReasoningPanelProps) {
  const bb = useBigBlind();
  const ref = useRef<HTMLDivElement>(null);
  useFillIn(ref, !blank);

  const phase = displayState?.phase;
  const playerName = displayState?.playerName || (bare ? '' : STAGE[street ?? ''] || 'Next action');
  const reason = displayState?.reason;
  const action = displayState?.action;
  const amount = displayState?.amount || 0;
  const isIdle = !displayState;
  const isThinking = phase === 'thinking';
  const isReasoning = phase === 'reasoning';
  const isRevealed = phase === 'revealed';
  const showReason = isReasoning || isRevealed;
  const showShotClock = (isThinking || isReasoning) && clock !== null;
  const clockRef = useRef<HTMLSpanElement>(null);
  useSecondsDraw(showShotClock && clock ? now => clockMs(arrivedClock(clock), now) : null, s => {
    const e = clockRef.current;
    if (!e || s === null) return;
    e.textContent = `${s}s`;
    e.style.color = s <= 5 ? 'rgb(235, 87, 87)' : BLUE;
  }, () => !!clock && arrivedClock(clock).running, clockRef, clock && clockKey(arrivedClock(clock)));

  const getReasonFontSize = (text: string | null | undefined) => {
    if (!text) return 'text-body leading-5';
    const len = text.length;
    if (len < 100) return 'text-body leading-5';
    if (len < 200) return 'text-small leading-4';
    return 'text-small';
  };
  const reasonFontSize = getReasonFontSize(reason);
  const spokenAction = action ? `${action.toLowerCase().replace('_', '-')}${amount > 0 ? ` ${formatAmount(amount, bb)}` : ''}` : '';
  const announcement = showReason && action ? `${playerName}: ${spokenAction}.${reason ? ` ${reason}` : ''}` : '';

  return (
    <div 
      ref={ref}
      data-reasoning-panel
      className={`relative bg-white h-[100px] rounded overflow-hidden ${blank ? '[&>*]:invisible' : ''}`}
      style={{ boxShadow: 'rgba(15, 15, 15, 0.1) 0px 0px 0px 1px, rgba(15, 15, 15, 0.1) 0px 2px 4px' }}
    >
      <p className="sr-only" aria-live="polite">{announcement}</p>
      <div className="flex h-full">
        <div 
          className={`w-[200px] shrink-0 flex flex-col items-center justify-center border-r border-notion`}
          style={{ 
            background: !isIdle ? 'rgba(35, 131, 226, 0.06)' :
                        'rgba(55, 53, 47, 0.02)'
          }}
        >
          <div className="flex items-center justify-center gap-s2 w-full px-s2">
            {!isIdle && <LLMLogo model={playerName} size={18} />}
            <span data-actor className="text-body leading-5 font-bold truncate" style={{ color: 'rgb(55, 53, 47)' }}>{playerName}</span>
          </div>
          
          {(
            <div className={`flex items-center gap-s1 mt-s1 ${showShotClock ? '' : 'invisible'}`}>
              <span ref={clockRef} data-clock className="h-7 text-title leading-7 font-bold tabular-nums" />
            </div>
          )}
        </div>

        <div className="flex-1 flex flex-col justify-center px-s4 min-w-0">
          {isThinking && (
            <div className="text-body leading-5 italic flex items-center gap-s2" style={{ color: MUTED }}>
              <span className="inline-block w-2 h-2 rounded-full animate-pulse" style={{ background: MUTED }} />
              Thinking…
            </div>
          )}
          
          {showReason && action && (
            <>
              <div className="flex flex-wrap items-center gap-x-s2 mb-s1 leading-[16.5px]">
                <span className="caps">Reasoning</span>
                {action && (
                  <span className="flex flex-row items-center gap-s1">
                    <span className="text-small uppercase font-bold tracking-wider" style={{ color: 'rgb(55, 53, 47)' }}>{action.replace('_', '-')}</span>
                    {amount > 0 && action !== 'FOLD' && action !== 'CHECK' && (
                      <span data-chips={amount} className="text-small tabular-nums whitespace-nowrap" style={{ color: MUTED }}>{formatAmount(amount, bb)}</span>
                    )}
                  </span>
                )}
                {mark}
              </div>
              {reason && (
                <p data-reason className={`${reasonFontSize} italic line-clamp-3 leading-snug`} style={{ color: 'rgb(55, 53, 47)' }}>
                  <TypewriterText key={`${turnKey}|${reason}`} text={reason} turn={turnKey} whole={whole} pace={pace} />
                </p>
              )}
            </>
          )}
          
          {isIdle && !bare && (
            <div className="text-body italic" style={{ color: MUTED }}>
              Waiting for next action…
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function Caption({ displayState, blank = false, turnKey, mark, pace }: { displayState: DisplayState | null; blank?: boolean; turnKey: string; mark?: React.ReactNode; pace?: number }) {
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
      className={`w-full min-h-[76px] text-left bg-white rounded px-s4 py-s2 ${blank ? '[&>*]:invisible' : ''}`}
      style={{ boxShadow: 'rgba(15, 15, 15, 0.1) 0px 0px 0px 1px, rgba(15, 15, 15, 0.1) 0px 2px 4px', color: 'rgb(55, 53, 47)' }}
    >
      <span className="sr-only" aria-live="polite">{shown && action ? `${d.playerName}: ${said}.${reason ? ` ${reason}` : ''}` : ''}</span>
      <span className="flex items-center gap-s2 h-5 text-body whitespace-nowrap min-w-0">
        {d ? <LLMLogo model={d.playerName} size={16} /> : null}
        <span data-lcp="caption-name" className="font-bold truncate">{d ? d.playerName : 'Waiting for the next action…'}</span>
        {action && (
          <span className="flex items-center gap-s1 shrink-0 text-small">
            <span className="uppercase font-bold tracking-wider">{action.replace('_', '-')}</span>
            {amount > 0 && action !== 'FOLD' && action !== 'CHECK' && <span data-chips={amount} className="tabular-nums" style={{ color: MUTED }}>{formatAmount(amount, bb)}</span>}
          </span>
        )}
        {mark}
      </span>
      <span
        data-lcp="caption-reason"
        className={`block mt-s1 text-body leading-[18px] italic ${expanded ? '' : 'line-clamp-2'}`}
        style={!expanded && reason && reason.length > 70 ? { maskImage: 'linear-gradient(#000, #000) top / 100% calc(100% - 18px) no-repeat, linear-gradient(to right, #000 55%, transparent) bottom / 100% 18px no-repeat' } : undefined}
      >
        {d?.phase === 'thinking' ? <span style={{ color: MUTED }}>Thinking…</span> : reason ? <TypewriterText key={`${turnKey}|${reason}`} text={reason} turn={turnKey} pace={pace} /> : null}
      </span>
    </button>
  );
}
