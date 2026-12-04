'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, SquaresFour } from '@phosphor-icons/react';
import { NEXT_STYLE } from '@/components/Section';
import { EASE } from '@/components/TablesOverview';
import { type Dir } from '@/lib/tableGrid';
import { CENTRE, DPAD_INK, DPAD_VARS, type DpadHot, dpadLabelOf, dpadLabels, dpadTopCss, noTableName } from '@/lib/dpad';
import { HEAD, SUBTITLE_LINE } from '@/lib/stageFit';
import { DPAD_RADIUS, ICON as CONTROL_ICON } from '@/lib/controls';

const ICON = { left: ArrowLeft, right: ArrowRight, up: ArrowUp, down: ArrowDown };
const QUIET = 'rgba(55, 53, 47, 0.72)';
const DPAD_ICON = CONTROL_ICON.md;
const CENTRE_ICON = CONTROL_ICON.md;
const CELL = { up: 'col-start-2 row-start-1', left: 'col-start-1 row-start-1 row-span-3', right: 'col-start-3 row-start-1 row-span-3', down: 'col-start-2 row-start-3' } as const;
const FACE = 'flex size-ctl-sm items-center justify-center rounded-full transition-colors group-focus-visible:outline-2 group-focus-visible:outline-offset-1 group-focus-visible:outline-[rgb(31,111,196)]';
const HOT = 'group-hover:bg-[rgba(55,53,47,0.1)] group-active:bg-[rgba(55,53,47,0.16)]';

function useFadeIn<T extends HTMLElement>(given?: React.RefObject<T | null>) {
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
    <div ref={ref} data-table-nav data-dpad className="flex items-start gap-s2" style={{ ...DPAD_VARS, pointerEvents: still ? 'none' : undefined } as React.CSSProperties}>
      <div role="group" aria-label="Neighbour tables" className="grid shrink-0 border bg-white shadow-sm" style={{ ...NEXT_STYLE, borderRadius: DPAD_RADIUS, width: 'var(--dpad-box)', height: 'var(--dpad-box)', gridTemplateColumns: 'repeat(3, var(--dpad-cell))', gridTemplateRows: 'repeat(3, var(--dpad-cell))' }}>
        {arrows.map(({ dir, label }) => {
          const Icon = ICON[dir], off = !label;
          return (
            <button key={dir} type="button" data-dpad-arrow={dir} aria-disabled={off || undefined} aria-label={label ?? noTableName(dir)} title={label ?? undefined}
              onClick={off ? undefined : () => onGo(dir)} {...hover(dir)}
              className={`${CELL[dir]} group flex items-center justify-center outline-none ${off ? 'cursor-default' : 'cursor-pointer'}`}>
              <span className={`${FACE} ${off ? '' : HOT}`}>
                <Icon size={DPAD_ICON} weight="bold" aria-hidden style={{ color: off ? DPAD_INK.off : DPAD_INK.on }} />
              </span>
            </button>
          );
        })}
        <button ref={centreRef} type="button" aria-label={CENTRE} title={CENTRE} onClick={onCentre} {...hover('centre')}
          onPointerDown={warm} onPointerEnter={() => { setHot('centre'); warm?.(); }} onFocus={e => { if (e.currentTarget.matches(':focus-visible')) setHot('centre'); warm?.(); }}
          className="col-start-2 row-start-2 group flex items-center justify-center outline-none cursor-pointer">
          <span className={`${FACE} ${HOT}`}>
            <SquaresFour size={CENTRE_ICON} weight="bold" aria-hidden style={{ color: DPAD_INK.on }} />
          </span>
        </button>
      </div>
      <span data-dpad-label aria-hidden className="inline-grid text-small font-semibold whitespace-nowrap tabular-nums" style={{ color: QUIET, marginTop: `calc(${(HEAD.title - SUBTITLE_LINE) / 2}px - ${dpadTopCss(HEAD.title + HEAD.gap + HEAD.status)})` }}>
        {dpadLabels(arrows).map(n => <span key={n} style={{ gridArea: '1 / 1', visibility: n === shown ? 'visible' : 'hidden' }}>{n}</span>)}
      </span>
    </div>
  );
}
