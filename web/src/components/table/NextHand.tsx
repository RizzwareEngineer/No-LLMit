"use client";

import { useRef } from "react";
import { CircleNotch } from "@phosphor-icons/react";
import { useSecondsDraw } from "@/hooks/useSecondsDraw";
import { arrivedDealAt } from "@/lib/stream";
import { BLUE, SHADOW, TEXT } from "@/lib/tokens";

export default function NextHand({ dealAt, boxed = false }: { dealAt: number; boxed?: boolean }) {
  const line = useRef<HTMLElement>(null), left = useRef<HTMLSpanElement>(null);
  useSecondsDraw(now => arrivedDealAt(dealAt) - now, seconds => {
    if (seconds === null || !line.current || !left.current) return;
    left.current.textContent = `${seconds}s`;
    line.current.style.visibility = seconds > 0 ? '' : 'hidden';
  }, () => true, arrivedDealAt(dealAt));
  const words = <>Next hand in <span ref={left} className="font-bold tabular-nums" /></>;
  if (!boxed) return <span ref={line}>{words}</span>;
  return (
    <div ref={el => { line.current = el; }} data-lod-text className="flex items-center gap-s2 bg-white px-s4 py-s2 rounded" style={{ boxShadow: SHADOW }}>
      <CircleNotch size={14} className="animate-spin" style={{ color: BLUE }} />
      <span className="text-small" style={{ color: TEXT }}>{words}</span>
    </div>
  );
}
