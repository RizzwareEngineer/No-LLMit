"use client";

import { ChipColumns, useFar } from "./StackGlyph";
import { Held } from "@/components/ui";
import { useAmountTexts, useBigBlind } from "@/lib/amounts";
import { formatAmount } from "@/lib/format";
import { FELT_ROOM } from "./chips";
import { SPACE } from "@/lib/spacing";
import { TEXT } from "@/lib/tokens";

const FAR_TEXT = { maxWidth: 'calc(var(--lod-o) * 8em)', marginLeft: 'calc(var(--lod-o) * var(--spacing-s2))', overflow: 'hidden' } as const;

export default function ChipAmount({ amount, chips = amount, gap = SPACE.s2 }: { amount: number; chips?: number; gap?: number }) {
  const bb = useBigBlind(), texts = useAmountTexts(amount), far = useFar();
  return (
    <>
      <ChipColumns amount={chips} room={FELT_ROOM} />
      <span data-lod-text className="text-small font-bold tabular-nums leading-5 whitespace-nowrap" style={{ color: TEXT, ...(far ? FAR_TEXT : { marginLeft: gap }) }}>
        <Held now={formatAmount(amount, bb)} all={texts} nowProps={{ 'data-chips': amount }} />
      </span>
    </>
  );
}
