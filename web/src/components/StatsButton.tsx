'use client';

import { ArrowDown, ArrowUp } from '@phosphor-icons/react';
import { NEXT_BUTTON, NEXT_STYLE, PILL_MIN } from '@/components/Section';

type Props = { onClick: () => void; up?: boolean; className?: string; ref?: React.Ref<HTMLButtonElement> } & Record<`data-${string}`, unknown>;

export default function StatsButton({ onClick, up = false, className = '', ref, ...data }: Props) {
  const Arrow = up ? ArrowUp : ArrowDown;
  return (
    <button ref={ref} type="button" onClick={onClick} {...data} data-pill className={`${className} ${NEXT_BUTTON} ${PILL_MIN}`} style={NEXT_STYLE} suppressHydrationWarning>
      Stats <Arrow size={16} weight="bold" aria-hidden />
    </button>
  );
}
