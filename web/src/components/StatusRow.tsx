"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import SoundToggle, { UnitToggle } from "@/components/SoundToggle";
import { useFillIn, useRememberedBox } from "@/lib/boxes";
import { prefersReducedMotion } from "@/lib/layout";
import { unitBoxAttr } from "@/lib/stageUnit";
import { EASE, MUTED, TEXT } from "@/lib/tokens";
import { stakesText } from "@/lib/format";
import { elapsedClock } from "@/lib/time";

const widthOf = (el: HTMLElement) => parseFloat(getComputedStyle(el).width) || 0;
function ElapsedClock({ startedAt }: { startedAt?: string }) {
  const [elapsedTime, setElapsedTime] = useState('00:00:00');
  useLayoutEffect(() => {
    if (!startedAt) return;
    const serverStartTime = new Date(startedAt);
    const updateTimer = () => {
      setElapsedTime(elapsedClock(serverStartTime.getTime(), Date.now()));
    };
    updateTimer();
    const interval = setInterval(updateTimer, 1000);
    return () => clearInterval(interval);
  }, [startedAt]);
  return <span className="text-body tabular-nums" style={{ color: MUTED }}>{elapsedTime}</span>;
}

export default function StatusRow({ className = '', line = false, statusKnown, handKnown, noHand, perTable = true, fold = false, zooming = 0, isLive, label, watching, handNumber, stakes, startedAt, reserve }: {
  className?: string; line?: boolean; statusKnown: boolean; handKnown: boolean; noHand: boolean; perTable?: boolean; fold?: boolean; zooming?: number; isLive: boolean; label: string; watching: number | undefined;
  handNumber: number; stakes: { smallBlind: number; bigBlind: number }; startedAt?: string;
  reserve?: { hands: string[]; stakes: string[] };
}) {
  const held = (now: string, all: string[]) => (
    <span className="inline-grid justify-items-center">
      {[now, ...all.filter(l => l !== now)].map((l, i) => <span key={i} aria-hidden={i ? true : undefined} style={{ gridArea: '1 / 1', visibility: i ? 'hidden' : undefined }}>{l}</span>)}
    </span>
  );
  const labelRef = useRef<HTMLDivElement>(null), handRef = useRef<HTMLDivElement>(null);
  const [midW, setMidW] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = handRef.current;
    if (!fold || !el) return;
    const ro = new ResizeObserver(() => setMidW(widthOf(el)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [fold]);
  useLayoutEffect(() => {
    const el = handRef.current;
    if (fold && el && Math.abs(widthOf(el) - (midW ?? -1)) > 0.01) setMidW(widthOf(el));
  }, [fold, midW, handNumber, stakes.smallBlind, stakes.bigBlind, reserve, handKnown, noHand, statusKnown, perTable]);
  const glide = (p: string) => `${p} ${zooming}ms ${EASE}`;
  const midStyle: CSSProperties | undefined = fold ? {
    width: perTable ? midW ?? undefined : 0, marginLeft: perTable ? 0 : -16, opacity: perTable ? 1 : 0,
    transition: prefersReducedMotion() || !zooming ? 'none' : ['width', 'margin-left', 'opacity'].map(glide).join(', '),
  } : undefined;
  useFillIn(labelRef, statusKnown);
  useFillIn(handRef, handKnown || noHand);
  const [labelBox, labelSize, labelAttrs] = useRememberedBox<HTMLSpanElement>('status-label', statusKnown, 'wh');
  const [handBox, handSize, handAttrs] = useRememberedBox<HTMLSpanElement>(fold && reserve ? 'hand-no-tables' : 'hand-no', handKnown, 'wh');
  const stakesItem = <span className="text-body" style={{ color: MUTED }}>{reserve ? held(stakesText(stakes.smallBlind, stakes.bigBlind), reserve.stakes) : stakesText(stakes.smallBlind, stakes.bigBlind)}</span>;
  const perTableItems = noHand ? stakesItem : (
    <>
      <span ref={handBox} {...handAttrs} className="text-body tabular-nums" style={{ color: MUTED, ...handSize }}>{reserve ? held(`Hand ${handNumber || '0'}`, reserve.hands) : <>Hand {handNumber || '0'}</>}</span>
      <div className="h-4 w-px" style={{ background: 'rgba(55, 53, 47, 0.09)' }} />
      {stakesItem}
      <div className="h-4 w-px" style={{ background: 'rgba(55, 53, 47, 0.09)' }} />
      <ElapsedClock startedAt={startedAt} />
    </>
  );
  const handItems = (
    <div ref={handRef} data-status-hand className={`${fold ? 'flex items-center gap-x-s4 shrink-0' : 'contents'} ${handKnown || noHand ? '' : '[&>*]:invisible'}`}>
      <div className="h-4 w-px" style={{ background: 'rgba(55, 53, 47, 0.09)' }} />
      {fold ? <span {...{ [unitBoxAttr('status')]: '' }} className="inline-grid [&>*]:[grid-area:1/1]"><span className="flex items-center gap-x-s4">{perTableItems}</span></span> : perTableItems}
      <span className="flex items-center gap-x-s4 !visible">
        <span className="h-4 w-px" style={{ background: 'rgba(55, 53, 47, 0.09)' }} />
        <UnitToggle />
      </span>
    </div>
  );
  return (
    <div data-status-row className={`${line ? 'flex-nowrap whitespace-nowrap' : 'mb-s1 flex-wrap'} flex items-center justify-center gap-x-s4 gap-y-s1 [&_button]:relative [&_button]:after:absolute [&_button]:after:inset-x-0 [&_button]:after:-inset-y-1.5 [&_button]:after:content-[''] ${className}`}>
      <div ref={labelRef} className={`flex items-center gap-s2 ${statusKnown ? '' : '[&>*]:invisible'}`}>
        <span
          aria-hidden
          className="inline-block w-2.5 h-2.5 rounded-full"
          style={{ background: isLive ? 'rgb(220, 38, 38)' : MUTED }}
        />
        <span ref={labelBox} {...labelAttrs} className="text-body font-semibold tabular-nums" style={{ color: TEXT, ...labelSize }}>
          {label}
          {statusKnown && watching !== undefined && ` · ${watching.toLocaleString('en-US')} watching`}
        </span>
        <span className="!visible ml-s1"><SoundToggle /></span>
      </div>

      {fold ? <div aria-hidden={!perTable || undefined} inert={!perTable || undefined} className="flex items-center overflow-hidden shrink-0" style={midStyle}>{handItems}</div> : handItems}
    </div>
  );
}
