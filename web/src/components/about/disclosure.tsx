'use client';

import { CaretRight } from '@phosphor-icons/react';
import { useLayoutEffect, useRef, useState } from 'react';
import { BLUE, MUTED, TEXT } from '@/lib/stats';
import { LABEL } from '@/components/about/content';

export function useOverflows<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [over, setOver] = useState(false);
  useLayoutEffect(() => {
    const e = ref.current;
    if (!e) return;
    const check = () => setOver(e.scrollHeight > e.clientHeight + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(e);
    if (e.firstElementChild) ro.observe(e.firstElementChild);
    return () => ro.disconnect();
  });
  return [ref, over] as const;
}

export type DisclosureProps = {
  id: string;
  title: string;
  preview: string;
  note?: string;
  open: boolean;
  onToggle: () => void;
  lit?: boolean;
  dim?: boolean;
  onHot?: (on: boolean) => void;
  pre?: boolean;
  children: React.ReactNode;
};

export default function Disclosure({ id, title, preview, note, open, onToggle, lit = false, dim = false, onHot, pre = true, children }: DisclosureProps) {
  const [box, over] = useOverflows<HTMLDivElement>();
  const head = `about-${id}`, body = `about-${id}-body`;
  return (
    <section
      data-prompt={id}
      data-disclosure={id}
      data-open={open || undefined}
      data-lit={lit || undefined}
      onPointerEnter={onHot && (() => onHot(true))}
      onPointerLeave={onHot && (e => { if (e.pointerType !== 'touch') onHot(false); })}
      className={`flex flex-col gap-s1 min-w-0 motion-safe:transition-opacity ${open ? 'flex-1 min-h-0' : 'shrink-0'} ${dim ? 'opacity-35' : ''}`}
    >
      <h3 className="shrink-0">
        <button
          type="button"
          id={head}
          data-disclosure-head={id}
          aria-expanded={open}
          aria-controls={body}
          onClick={onToggle}
          className="w-full flex items-center gap-s2 h-8 px-s2 rounded text-left whitespace-nowrap outline-none hover:bg-[rgba(55,53,47,0.04)] focus-visible:[outline:2px_solid_rgb(35,131,226)]"
          style={{ boxShadow: `inset 2px 0 0 ${lit ? BLUE : 'transparent'}` }}
        >
          <CaretRight size={14} weight="bold" aria-hidden className={`shrink-0 motion-safe:transition-transform ${open ? 'rotate-90' : ''}`} style={{ color: lit ? BLUE : MUTED }} />
          <span data-prompt-title className={`${LABEL} shrink-0 motion-safe:transition-colors`} style={{ color: lit ? BLUE : TEXT }}>{title}</span>
          {open
            ? note && <span className="text-body truncate" style={{ color: MUTED }}>{note}</span>
            : <span data-disclosure-preview className="min-w-0 text-body truncate" style={{ color: MUTED }}>{preview}</span>}
          {open && over && <span data-scrolls className="ml-auto shrink-0 text-body" style={{ color: MUTED }}>scrolls</span>}
        </button>
      </h3>
      <div
        ref={box}
        id={body}
        role="region"
        aria-labelledby={head}
        hidden={!open}
        data-prompt-text
        tabIndex={open && over ? 0 : undefined}
        className={`min-h-0 flex-1 overflow-auto px-s3 py-s2 rounded-r text-body leading-normal break-words outline-none border-l-2 motion-safe:transition-colors focus-visible:[outline:2px_solid_rgb(35,131,226)] ${pre ? 'whitespace-pre-wrap' : ''}`}
        style={{ background: 'rgba(55, 53, 47, 0.04)', color: TEXT, borderColor: lit ? BLUE : 'transparent' }}
      >
        <div>{children}</div>
      </div>
    </section>
  );
}
