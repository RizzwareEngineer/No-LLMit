"use client";

import NumberFlow from "@number-flow/react";
import { amountParts, useAmountTexts, useBigBlind } from "@/lib/amounts";
import { formatAmount } from "@/lib/format";

const LOOK = {
  phone: { box: 'h-[30px] px-s3', label: '', amount: 'text-body leading-5' },
  desk: { box: 'p-s2 px-s4', label: 'leading-4', amount: 'text-title leading-7' },
} as const;

export default function Pot({ pot, view, size }: { pot: number; view: string | null | undefined; size: 'phone' | 'desk' }) {
  const bb = useBigBlind(), texts = useAmountTexts(pot), { value, format, suffix } = amountParts(pot, bb), look = LOOK[size];
  return (
    <div data-chips={pot} data-lod-pot className={`flex flex-row items-center gap-s2 bg-white border-2 border-(--ink) shadow-sm ${look.box}`} aria-label={`Pot ${formatAmount(pot, bb)}`}>
      <div data-lod-text data-lod-pot-label className={`caps ${look.label}`}>POT</div>
      <div className={`${look.amount} relative grid justify-items-center text-(--ink) font-bold tabular-nums`}>
        {texts.map(t => <span key={t} aria-hidden className="whitespace-nowrap" style={{ gridArea: '1 / 1', visibility: 'hidden' }}>{t}</span>)}
        <span className="absolute left-1/2 top-0 -translate-x-1/2 whitespace-nowrap"><NumberFlow key={view} value={value} format={format} suffix={suffix} locales="en-US" /></span>
      </div>
    </div>
  );
}
