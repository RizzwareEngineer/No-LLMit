"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import LiveDot from "@/components/live/LiveDot";
import { type Status, stakesOf, watchingText } from "@/components/live/status";
import SoundToggle, { UnitToggle } from "@/components/SoundToggle";
import { Held } from "@/components/ui";
import { useFillIn, useRememberedBox } from "@/lib/boxes";
import { stakesText } from "@/lib/format";
import { prefersReducedMotion } from "@/lib/layout";
import { type Way, hasOverview, textSeen, zoomOf } from "@/lib/overviewMachine";
import { TEXT_IN_MS, TEXT_OUT_MS, unitBoxAttr } from "@/lib/stageUnit";
import type { TableView } from "@/lib/stream";
import { elapsedClock } from "@/lib/time";
import { EASE, MUTED, TEXT } from "@/lib/tokens";

const RULE = { className: 'h-4 w-px', style: { background: 'rgba(55, 53, 47, 0.09)' } };
const handText = ({ gameState }: TableView) => `Hand ${gameState?.handNumber || '0'}`;
const stakesTextOf = (t: TableView) => { const { smallBlind, bigBlind } = stakesOf(t); return stakesText(smallBlind, bigBlind); };

function ElapsedClock({ startedAt }: { startedAt?: string }) {
  const [elapsedTime, setElapsedTime] = useState('00:00:00');
  useLayoutEffect(() => {
    if (!startedAt) return;
    const start = new Date(startedAt).getTime();
    const update = () => setElapsedTime(elapsedClock(start, Date.now()));
    update();
    const interval = setInterval(update, 1000);
    return () => clearInterval(interval);
  }, [startedAt]);
  return <span className="text-body tabular-nums" style={{ color: MUTED }}>{elapsedTime}</span>;
}

function LiveLabel({ status: { known, live, label, watching } }: { status: Status }) {
  const ref = useRef<HTMLDivElement>(null);
  useFillIn(ref, known);
  const [box, size, attrs] = useRememberedBox<HTMLSpanElement>('status-label', known, 'wh');
  return (
    <div ref={ref} className={`flex items-center gap-s2 ${known ? '' : '[&>*]:invisible'}`}>
      <LiveDot live={live} className="w-2.5 h-2.5" />
      <span ref={box} {...attrs} className="text-body font-semibold tabular-nums" style={{ color: TEXT, ...size }}>
        {label}
        {known && watching !== undefined && ` · ${watchingText(watching)}`}
      </span>
      <span className="!visible ml-s1"><SoundToggle /></span>
    </div>
  );
}

function Hand({ status: { handKnown, noHand }, table, reserved }: { status: Status; table: TableView; reserved: readonly TableView[] | null }) {
  const [box, size, attrs] = useRememberedBox<HTMLSpanElement>(reserved ? 'hand-no-tables' : 'hand-no', handKnown, 'wh');
  const text = (of: (t: TableView) => string) => (reserved ? <Held now={of(table)} all={reserved.map(of)} align="center" /> : of(table));
  const stakes = <span className="text-body" style={{ color: MUTED }}>{text(stakesTextOf)}</span>;
  if (noHand) return stakes;
  return (
    <>
      <span ref={box} {...attrs} className="text-body tabular-nums" style={{ color: MUTED, ...size }}>{text(handText)}</span>
      <div {...RULE} />
      {stakes}
      <div {...RULE} />
      <ElapsedClock startedAt={table.gameState?.gameStartTime} />
    </>
  );
}

function Folding({ way, children }: { way: Way; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number>();
  useLayoutEffect(() => {
    const inside = box.current!.firstElementChild!;
    const ro = new ResizeObserver(() => flushSync(() => setWidth(parseFloat(getComputedStyle(inside).width) || 0)));
    ro.observe(inside);
    return () => ro.disconnect();
  }, []);
  const open = textSeen(way), zoom = zoomOf(way), ms = zoom === 'in' ? TEXT_IN_MS : TEXT_OUT_MS;
  const transition = !zoom || prefersReducedMotion() ? 'none' : ['width', 'margin-left', 'opacity'].map(p => `${p} ${ms}ms ${EASE}`).join(', ');
  return (
    <div ref={box} aria-hidden={!open || undefined} inert={!open || undefined} className="flex items-center overflow-hidden shrink-0"
      style={{ width: open ? width : 0, marginLeft: open ? 0 : -16, opacity: open ? 1 : 0, transition }}>
      {children}
    </div>
  );
}

export default function StatusRow({ status, table, tables, way }: { status: Status; table: TableView; tables: readonly TableView[]; way: Way }) {
  const folds = hasOverview(way), seen = status.handKnown || status.noHand;
  const ref = useRef<HTMLDivElement>(null);
  useFillIn(ref, seen);
  const hand = <Hand status={status} table={table} reserved={folds && !way.landing ? tables : null} />;
  const handItems = (
    <div ref={ref} data-status-hand className={`${folds ? 'flex items-center gap-x-s4 shrink-0' : 'contents'} ${seen ? '' : '[&>*]:invisible'}`}>
      <div {...RULE} />
      {folds ? <span {...{ [unitBoxAttr('status')]: '' }} className="inline-grid [&>*]:[grid-area:1/1]"><span className="flex items-center gap-x-s4">{hand}</span></span> : hand}
      <span className="flex items-center gap-x-s4 !visible">
        <span {...RULE} />
        <UnitToggle />
      </span>
    </div>
  );
  return (
    <div data-status-row className={`flex-nowrap whitespace-nowrap flex items-center justify-center gap-x-s4 gap-y-s1 [&_button]:relative [&_button]:after:absolute [&_button]:after:inset-x-0 [&_button]:after:-inset-y-1.5 [&_button]:after:content-['']`}>
      <LiveLabel status={status} />
      {folds ? <Folding way={way}>{handItems}</Folding> : handItems}
    </div>
  );
}
