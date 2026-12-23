"use client";

import type { CSSProperties } from "react";
import ChipAmount from "@/components/table/ChipAmount";
import { formatAmount, useBigBlind } from "@/lib/amounts";
import { topChip } from "@/lib/chips";
import { SPACE } from "@/lib/spacing";

type BetProps = { seat: number; amount: number; style: CSSProperties };

export function PhoneBet({ seat, amount, style }: BetProps) {
  const bb = useBigBlind();
  if (amount <= 0) return null;
  return (
    <div data-bet={seat} className="absolute flex items-center" style={style} title={`Bet ${formatAmount(amount, bb)}`}>
      <ChipAmount amount={amount} chips={topChip(amount)} gap={SPACE.s1} />
    </div>
  );
}

export function DeskBet({ seat, amount, style }: BetProps) {
  const bb = useBigBlind();
  if (amount <= 0) return null;
  return (
    <div data-bet={seat} className="absolute flex items-center max-md:hidden" style={style} title={`Bet ${formatAmount(amount, bb)}`}>
      <ChipAmount amount={amount} />
    </div>
  );
}
