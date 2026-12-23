"use client";

import { useRef } from "react";
import { clockColor, useClockDraw } from "@/hooks/useSecondsDraw";
import { clockShare, type Clock } from "@/lib/stream";

const R = 27, AROUND = 2 * Math.PI * R, SIZE = 2 * R + 4, MIDDLE = R + 2;

export default function ClockRing({ clock, x, y }: { clock: Clock | null; x: number; y: number }) {
  const arc = useRef<SVGCircleElement>(null);
  useClockDraw(clock, seconds => {
    const share = seconds === null || !clock ? 1 : clockShare(seconds, clock.budgetMs);
    arc.current?.setAttribute('stroke-dashoffset', String(AROUND * (1 - share)));
    arc.current?.setAttribute('stroke', clockColor(seconds));
  });
  return (
    <svg data-clock-ring aria-hidden width={SIZE} height={SIZE} className="absolute -rotate-90" style={{ left: x - MIDDLE, top: y - MIDDLE }}>
      <circle cx={MIDDLE} cy={MIDDLE} r={R} fill="none" stroke="rgba(31, 111, 196, 0.15)" strokeWidth={3} />
      <circle ref={arc} cx={MIDDLE} cy={MIDDLE} r={R} fill="none" strokeWidth={3} strokeLinecap="round"
        strokeDasharray={AROUND} className="motion-safe:transition-[stroke-dashoffset] motion-safe:duration-1000 motion-safe:ease-linear" />
    </svg>
  );
}
