"use client";

import { useBigBlind } from "@/lib/amounts";
import { formatAmount } from "@/lib/format";
import type { Winner } from "./felt";

export function PhoneWinnerBox({ winners: [first, ...others] }: { winners: Winner[] }) {
  const bb = useBigBlind();
  return (
    <div data-pot className="h-[30px] max-w-[220px] px-s3 flex items-center gap-s1 bg-(--win-tint) border border-(--win) text-small leading-4 whitespace-nowrap">
      <span className="text-(--win) font-bold truncate">{first.name}</span>
      <span data-chips={first.amount} className="text-(--win) tabular-nums">+{formatAmount(first.amount, bb)}</span>
      {others.length > 0 && <span className="text-(--win)">+{others.length}</span>}
    </div>
  );
}

export function DeskWinnerBox({ winners: [first, ...others] }: { winners: Winner[] }) {
  const bb = useBigBlind();
  return (
    <div data-pot data-lod-text className="relative z-10 flex flex-col items-center bg-(--win-tint) border border-(--win) overflow-hidden p-s2 px-s3 max-w-full">
      <div className="text-center">
        <span className="text-(--win) font-bold text-small leading-4">{first.name}</span>
        <span data-chips={first.amount} className="text-(--win) text-small leading-4 whitespace-nowrap tabular-nums"> +{formatAmount(first.amount, bb)}</span>
        <div className="text-(--win) text-small truncate">{first.handDesc}</div>
      </div>
      {others.length > 0 && <span className="text-(--win) text-small">+{others.length} more</span>}
    </div>
  );
}
