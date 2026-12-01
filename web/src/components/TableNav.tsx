'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, SquaresFour } from '@phosphor-icons/react';
import { NEXT_STYLE } from '@/components/Section';
import { EASE } from '@/components/TablesOverview';
import { type Dir } from '@/lib/tableGrid';
import { CENTRE, type DpadHot, dpadLabelOf, dpadLabels, noTableName } from '@/lib/dpad';

const ICON = { left: ArrowLeft, right: ArrowRight, up: ArrowUp, down: ArrowDown };
const QUIET = 'rgba(55, 53, 47, 0.6)';
const FAINT = 'rgba(55, 53, 47, 0.2)';
const DPAD_ICON = 12;
const CENTRE_ICON = 14;
const CELL = { up: 'col-start-2 row-start-1', left: 'col-start-1 row-start-1 row-span-3', right: 'col-start-3 row-start-1 row-span-3', down: 'col-start-2 row-start-3' } as const;
const RING = 'outline-none focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-[rgb(31,111,196)]';

export function useFadeIn<T extends HTMLElement>(given?: React.RefObject<T | null>) {
  const own = useRef<T>(null), ref = given ?? own;
  useLayoutEffect(() => {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    ref.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: reduced ? 0 : 220, easing: EASE, fill: 'backwards' });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return ref;
}

export type DpadArrow = { dir: Dir; label: string | null };
export function DPad({ arrows, still, onGo, onCentre, centreRef, warm }: {
  arrows: DpadArrow[]; still: boolean; onGo: (d: Dir) => void; onCentre: () => void; centreRef?: React.RefObject<HTMLButtonElement | null>; warm?: () => void;
}) {
  const ref = useFadeIn<HTMLDivElement>();
  const [hot, setHot] = useState<DpadHot>(null);
  const shown = dpadLabelOf(arrows, hot);
  const hover = (h: Exclude<DpadHot, null>) => ({
    onPointerEnter: () => setHot(h), onPointerLeave: () => setHot(v => (v === h ? null : v)),
    onFocus: (e: React.FocusEvent<HTMLElement>) => { if (e.currentTarget.matches(':focus-visible')) setHot(h); }, onBlur: () => setHot(v => (v === h ? null : v)),
  });
  return (
    <div ref={ref} data-table-nav data-dpad className="flex items-center gap-s2" style={{ pointerEvents: still ? 'none' : undefined }}>
      <div role="group" aria-label="Neighbour tables" className="grid grid-cols-[20px_24px_20px] grid-rows-[13px_20px_13px] h-s12 rounded-[24px] border bg-white shadow-sm px-1" style={NEXT_STYLE}>
        {arrows.map(({ dir, label }) => {
          const Icon = ICON[dir], off = !label;
          return (
            <button key={dir} type="button" data-dpad-arrow={dir} aria-disabled={off || undefined} aria-label={label ?? noTableName(dir)} title={label ?? undefined}
              onClick={off ? undefined : () => onGo(dir)} {...hover(dir)}
              className={`${CELL[dir]} flex items-center justify-center rounded-full ${RING} ${off ? 'cursor-default' : 'hover:bg-[rgba(55,53,47,0.06)]'}`}>
              <Icon size={DPAD_ICON} weight="bold" aria-hidden style={{ color: off ? FAINT : QUIET }} />
            </button>
          );
        })}
        <button ref={centreRef} type="button" data-dpad-centre aria-label={CENTRE} title={CENTRE} onClick={onCentre} {...hover('centre')}
          onPointerDown={warm} onPointerEnter={() => { setHot('centre'); warm?.(); }} onFocus={e => { if (e.currentTarget.matches(':focus-visible')) setHot('centre'); warm?.(); }}
          className={`col-start-2 row-start-2 flex items-center justify-center rounded-full ${RING} hover:bg-[rgba(55,53,47,0.06)]`}>
          <SquaresFour size={CENTRE_ICON} weight="bold" aria-hidden style={{ color: QUIET }} />
        </button>
      </div>
      <span data-dpad-label aria-hidden className="inline-grid text-small font-medium whitespace-nowrap tabular-nums" style={{ color: QUIET }}>
        {dpadLabels(arrows).map(n => <span key={n} style={{ gridArea: '1 / 1', visibility: n === shown ? 'visible' : 'hidden' }}>{n}</span>)}
      </span>
    </div>
  );
}
