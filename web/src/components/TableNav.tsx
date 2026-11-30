'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from '@phosphor-icons/react';
import { NEXT_STYLE } from '@/components/Section';
import { EASE } from '@/components/TablesOverview';
import { type Dir } from '@/lib/tableGrid';
import { noTableName } from '@/lib/dpad';

const ICON = { left: ArrowLeft, right: ArrowRight, up: ArrowUp, down: ArrowDown };
const QUIET = 'rgba(55, 53, 47, 0.6)';
const FAINT = 'rgba(55, 53, 47, 0.2)';
const DPAD_ICON = 14;
const CELL = { left: 'row-span-2 col-start-1', up: 'col-start-2 row-start-1', down: 'col-start-2 row-start-2', right: 'row-span-2 col-start-3 row-start-1' } as const;

export function useFadeIn<T extends HTMLElement>(given?: React.RefObject<T | null>) {
  const own = useRef<T>(null), ref = given ?? own;
  useLayoutEffect(() => {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    ref.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: reduced ? 0 : 220, easing: EASE, fill: 'backwards' });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return ref;
}

export type DpadArrow = { dir: Dir; label: string | null };
export function DPad({ arrows, still, onGo }: { arrows: DpadArrow[]; still: boolean; onGo: (d: Dir) => void }) {
  const ref = useFadeIn<HTMLDivElement>();
  const [hot, setHot] = useState<Dir | null>(null);
  const shown = arrows.find(a => a.dir === hot)?.label ?? null;
  const names = [...new Set(arrows.flatMap(a => (a.label ? [a.label] : [])))];
  return (
    <div ref={ref} data-table-nav data-dpad className="flex items-center gap-s2" style={{ pointerEvents: still ? 'none' : undefined }}>
      <div role="group" aria-label="Neighbour tables" className="grid grid-cols-[28px_24px_28px] grid-rows-2 h-10 rounded-full border bg-white shadow-sm px-1" style={NEXT_STYLE}>
        {arrows.map(({ dir, label }) => {
          const Icon = ICON[dir], off = !label;
          return (
            <button key={dir} type="button" data-dpad-arrow={dir} aria-disabled={off || undefined} aria-label={label ?? noTableName(dir)} title={label ?? undefined}
              onClick={off ? undefined : () => onGo(dir)} onPointerEnter={() => setHot(dir)} onPointerLeave={() => setHot(h => (h === dir ? null : h))}
              onFocus={() => setHot(dir)} onBlur={() => setHot(h => (h === dir ? null : h))}
              className={`${CELL[dir]} flex items-center justify-center rounded-full outline-none focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-[rgb(31,111,196)] ${off ? 'cursor-default' : 'hover:bg-[rgba(55,53,47,0.06)]'}`}>
              <Icon size={DPAD_ICON} weight="bold" aria-hidden style={{ color: off ? FAINT : QUIET }} />
            </button>
          );
        })}
      </div>
      <span data-dpad-label aria-hidden className="inline-grid text-small font-medium whitespace-nowrap tabular-nums" style={{ color: QUIET }}>
        {names.map(n => <span key={n} style={{ gridArea: '1 / 1', visibility: n === shown ? 'visible' : 'hidden' }}>{n}</span>)}
      </span>
    </div>
  );
}
