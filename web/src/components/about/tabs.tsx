'use client';

import { useRef, useState } from 'react';
import { CARD_SHADOW } from '@/components/Section';
import { BLUE, MUTED } from '@/lib/stats';
import { tabStep } from '@/lib/aboutData';
import { RULE } from '@/components/about/content';

export type Tab = { id: string; label: string; body: React.ReactNode };

export default function Tabs({ id, label, tabs, className = '' }: { id: string; label: string; tabs: Tab[]; className?: string }) {
  const [at, setAt] = useState(0);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: React.KeyboardEvent) => {
    const n = tabStep(at, e.key, tabs.length);
    if (n === null) return;
    e.preventDefault();
    setAt(n);
    refs.current[n]?.focus();
  };
  return (
    <section aria-label={label} data-tabs={id} className={`shrink-0 flex flex-col rounded-lg bg-white ${className}`} style={{ boxShadow: CARD_SHADOW }}>
      <div role="tablist" aria-label={label} onKeyDown={onKey} className="flex h-8 px-s2" style={{ boxShadow: `inset 0 -1px 0 ${RULE}` }}>
        {tabs.map((t, i) => {
          const on = i === at;
          return (
            <button
              key={t.id}
              ref={e => { refs.current[i] = e; }}
              type="button"
              role="tab"
              id={`${id}-tab-${t.id}`}
              data-tab={t.id}
              aria-selected={on}
              aria-controls={`${id}-panel-${t.id}`}
              tabIndex={on ? 0 : -1}
              onClick={() => setAt(i)}
              className="h-8 px-s2 text-small font-medium uppercase tracking-wider whitespace-nowrap outline-none hover:bg-[rgba(55,53,47,0.04)] focus-visible:[outline:2px_solid_rgb(35,131,226)] motion-safe:transition-colors"
              style={{ color: on ? BLUE : MUTED, boxShadow: on ? `inset 0 -2px 0 ${BLUE}` : undefined }}
            >
              {t.label}
            </button>
          );
        })}
      </div>
      <div className="grid">
        {tabs.map((t, i) => {
          const on = i === at;
          return (
            <div
              key={t.id}
              role="tabpanel"
              id={`${id}-panel-${t.id}`}
              data-tab-panel={t.id}
              aria-labelledby={`${id}-tab-${t.id}`}
              aria-hidden={!on}
              inert={!on || undefined}
              tabIndex={on ? 0 : -1}
              className={`[grid-area:1/1] flex flex-col px-s3 py-s2 min-w-0 text-small leading-normal outline-none focus-visible:[outline:2px_solid_rgb(35,131,226)] ${on ? '' : 'invisible'}`}
            >
              {t.body}
            </div>
          );
        })}
      </div>
    </section>
  );
}
