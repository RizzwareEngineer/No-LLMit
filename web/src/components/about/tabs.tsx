'use client';

import { useRef, useState } from 'react';
import { MUTED, TEXT } from '@/lib/stats';
import { tabStep } from '@/lib/aboutData';
import { LABEL, RULE } from '@/components/about/content';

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
    <section aria-label={label} data-tabs={id} className={`shrink-0 flex flex-col ${className}`}>
      <div role="tablist" aria-label={label} onKeyDown={onKey} className="flex gap-s6 border-b" style={{ borderColor: RULE }}>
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
              className={`${LABEL} -mb-px py-s2 border-b-2 whitespace-nowrap outline-none focus-visible:[outline:2px_solid_rgb(35,131,226)] motion-safe:transition-colors`}
              style={{ color: on ? TEXT : MUTED, borderColor: on ? TEXT : 'transparent' }}
            >
              {t.label}
            </button>
          );
        })}
      </div>
      <div data-tab-box className="mt-s3 grid items-start">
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
              className={`[grid-area:1/1] min-w-0 outline-none focus-visible:[outline:2px_solid_rgb(35,131,226)] ${on ? '' : 'invisible'}`}
            >
              {t.body}
            </div>
          );
        })}
      </div>
    </section>
  );
}
