'use client';

import { useLayoutEffect, useRef } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from '@phosphor-icons/react';
import { NEXT_BUTTON, NEXT_STYLE } from '@/components/Section';
import { EASE } from '@/components/TablesOverview';


export type Dir = 'left' | 'right' | 'up' | 'down';
const ICON = { left: ArrowLeft, right: ArrowRight, up: ArrowUp, down: ArrowDown };
const LEADS = { left: true, up: true, right: false, down: false };
const QUIET = 'rgba(55, 53, 47, 0.6)';
export const PILL_ICON = 16;

export function useFadeIn<T extends HTMLElement>(given?: React.RefObject<T | null>) {
  const own = useRef<T>(null), ref = given ?? own;
  useLayoutEffect(() => {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    ref.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: reduced ? 0 : 220, easing: EASE, fill: 'backwards' });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- on mount
  return ref;
}

export type PillForm = 'full' | 'compact' | 'round' | 'small';
export function NavPill({ dir, label, stakes, form = 'full', where, at, still, onGo }: {
  dir: Dir; label: string; stakes: string; form?: PillForm; where?: string; at: React.CSSProperties; still: boolean; onGo: () => void;
}) {
  const ref = useFadeIn<HTMLButtonElement>(), Icon = ICON[dir];
  const icon = <Icon size={PILL_ICON} weight="bold" aria-hidden style={{ color: QUIET, flexShrink: 0 }} />;
  const text = form === 'full' ? label : form === 'compact' ? stakes : null;
  return (
    <button ref={ref} type="button" data-table-nav={dir} data-pill data-pill-form={form} data-pill-where={where} aria-label={`Go to table ${label.replace(' · ', ', ')}`} title={label} onClick={onGo}
      className={`absolute z-20 whitespace-nowrap tabular-nums outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[rgb(31,111,196)] ${NEXT_BUTTON} ${form === 'round' ? '!px-0 w-10' : form === 'small' ? '!px-0' : ''}`}
      style={{ ...NEXT_STYLE, ...at, pointerEvents: still ? 'none' : undefined }}>
      {LEADS[dir] && icon}{text}{!LEADS[dir] && icon}
    </button>
  );
}
