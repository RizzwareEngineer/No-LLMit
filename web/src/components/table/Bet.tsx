"use client";

import type { CSSProperties } from "react";
import ChipAmount from "./ChipAmount";
import { useBigBlind } from "@/lib/amounts";
import { formatAmount } from "@/lib/format";
import { topChip } from "./chips";
import { SPACE } from "@/lib/spacing";

export default function Bet({ seat, amount, style, phone = false }: { seat: number; amount: number; style: CSSProperties; phone?: boolean }) {
  const bb = useBigBlind();
  if (amount <= 0) return null;
  return (
    <div data-bet={seat} className="absolute flex items-center" style={style} title={`Bet ${formatAmount(amount, bb)}`}>
      <ChipAmount amount={amount} {...(phone && { chips: topChip(amount), gap: SPACE.s1 })} />
    </div>
  );
}
