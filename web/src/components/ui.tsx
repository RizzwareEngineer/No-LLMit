'use client';

import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Info } from '@phosphor-icons/react';
import { MUTED, TEXT } from '@/lib/stats';
import { SEG_BOX, SEG_ITEM } from '@/lib/controls';

export const SHADOW = 'rgba(15, 15, 15, 0.1) 0px 0px 0px 1px, rgba(15, 15, 15, 0.1) 0px 2px 4px';

export const CARD = 'card-chrome flex flex-col min-h-0 min-w-0 bg-white p-s4 rounded-lg';
export const CARD_SHADOW = 'rgba(15, 15, 15, 0.08) 0px 0px 0px 1px, rgba(15, 15, 15, 0.06) 0px 4px 16px';
export const HEADER = 'mb-s2 min-h-ctl flex flex-wrap items-center justify-between gap-x-s4 gap-y-s1';
export const TITLE = 'card-title';

const SEG_BG = { background: 'rgba(55, 53, 47, 0.06)' } as const;
const SEG_ON = { background: 'white', color: TEXT, boxShadow: SHADOW } as const;
const SEG_OFF = { color: MUTED } as const;

export function Segmented<T extends string | number>({ label, options, value, onChange }: {
  label: string;
  options: { label: string; value: T; disabled?: boolean }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div role="group" aria-label={label} data-seg className={SEG_BOX} style={SEG_BG}>
      {options.map(o => (
        <button
          key={o.label}
          onClick={() => onChange(o.value)}
          disabled={o.disabled}
          aria-pressed={value === o.value}
          className={`${SEG_ITEM} disabled:opacity-40`}
          style={value === o.value ? SEG_ON : SEG_OFF}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Tabs<T extends string>({ label, id, options, value, onChange, after, className = '' }: {
  label: string;
  id: string;
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  after: (now: T, key: string) => T | null;
  className?: string;
}) {
  const keyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const next = after(value, e.key);
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    onChange(next);
    e.currentTarget.querySelector<HTMLElement>(`#${id}-tab-${next}`)?.focus({ preventScroll: true });
  };
  return (
    <div role="tablist" aria-label={label} onKeyDown={keyDown} className={`${SEG_BOX} ${className}`} style={SEG_BG}>
      {options.map(o => (
        <button
          key={o.id}
          id={`${id}-tab-${o.id}`}
          type="button"
          role="tab"
          data-tab={o.id}
          aria-selected={value === o.id}
          aria-controls={`${id}-view-${o.id}`}
          tabIndex={value === o.id ? 0 : -1}
          onClick={() => onChange(o.id)}
          className={`${SEG_ITEM} flex-1 whitespace-nowrap outline-none focus-visible:[outline:2px_solid_rgb(35,131,226)] focus-visible:outline-offset-1 motion-safe:transition-[background-color,color,box-shadow]`}
          style={value === o.id ? SEG_ON : SEG_OFF}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Held({ now, all, className = '', align = 'start', style, nowProps }: { now: React.ReactNode; all: readonly string[]; className?: string; align?: 'start' | 'center' | 'end'; style?: React.CSSProperties; nowProps?: React.HTMLAttributes<HTMLSpanElement> & Record<`data-${string}`, unknown> }) {
  const rest = [...new Set(all)].filter(t => t !== now);
  return (
    <span className={`inline-grid ${className}`} style={{ justifyItems: align, ...style }}>
      <span {...nowProps} style={{ gridArea: '1 / 1' }}>{now}</span>
      {rest.map(t => <span key={t} aria-hidden style={{ gridArea: '1 / 1', visibility: 'hidden' }}>{t}</span>)}
    </span>
  );
}

export const Caps = ({ text }: { text: string }) => <>{text.split(/(bb\/100)/).map((part, i) => (i % 2 ? <span key={i} className="normal-case">{part}</span> : part))}</>;

export const TIP_SHADOW = 'rgba(15, 15, 15, 0.1) 0px 0px 0px 1px, rgba(15, 15, 15, 0.2) 0px 3px 8px';

export function useTip() {
  const [open, setOpen] = useState(false);
  const id = useId();
  const hover = { onMouseEnter: () => setOpen(true), onMouseLeave: () => setOpen(false) };
  return { open, setOpen, id, hover };
}
export type TipState = ReturnType<typeof useTip>;

export function InfoButton({ tip, label }: { tip: TipState; label: string }) {
  return (
    <button
      type="button"
      onClick={() => tip.setOpen(true)}
      onFocus={() => tip.setOpen(true)}
      onBlur={() => tip.setOpen(false)}
      onKeyDown={e => e.key === 'Escape' && tip.setOpen(false)}
      aria-label={label}
      aria-expanded={tip.open}
      aria-describedby={tip.id}
      className="inline-block p-s2 -m-s2 align-middle opacity-60 hover:opacity-100"
    >
      <Info size={12} aria-hidden />
    </button>
  );
}

export function Tip({ tip, className, children, ...rest }: { tip: TipState; className: string; children: React.ReactNode } & Record<`data-${string}`, unknown>) {
  const ref = useRef<HTMLSpanElement>(null);
  const { open } = tip;
  useLayoutEffect(() => {
    const t = ref.current;
    if (!open || !t) return;
    t.style.translate = '';
    let box = t.parentElement;
    while (box && getComputedStyle(box).overflowX === 'visible') box = box.parentElement;
    if (!box) return;
    const b = box.getBoundingClientRect(), r = t.getBoundingClientRect();
    const k = r.width / (t.offsetWidth || r.width) || 1;
    t.style.translate = `${(Math.max(0, b.left + 8 - r.left) || -Math.max(0, r.right - b.right + 8)) / k}px`;
  }, [open]);
  return (
    <span {...rest} ref={ref} id={tip.id} role="tooltip" hidden={!open}
      className={`absolute z-20 rounded bg-white p-s2 text-left text-body font-normal ${className}`} style={{ color: TEXT, boxShadow: TIP_SHADOW }}>
      {children}
    </span>
  );
}
