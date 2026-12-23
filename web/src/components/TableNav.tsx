'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, SquaresFour } from '@phosphor-icons/react';
import { EASE, MUTED } from '@/lib/tokens';
import { CENTRE, DPAD_BOX, DPAD_INK, DPAD_TOP, type DpadHot, dpadLabelOf, dpadLabels, noTableName } from '@/lib/dpad';
import { HEAD, SUBTITLE_LINE } from '@/lib/stageFit';
import type { Steps } from '@/components/overview/useSteps';
import { DPAD_CELL, DPAD_RADIUS, ICON as CONTROL_ICON, NEXT_STYLE } from '@/lib/controls';
import { prefersReducedMotion } from '@/lib/layout';

const ICON = { left: ArrowLeft, right: ArrowRight, up: ArrowUp, down: ArrowDown };
const CELL = { up: 'col-start-2 row-start-1', left: 'col-start-1 row-start-1 row-span-3', right: 'col-start-3 row-start-1 row-span-3', down: 'col-start-2 row-start-3' } as const;
const FACE = 'flex size-ctl-sm items-center justify-center rounded-full transition-colors group-focus-visible:outline-2 group-focus-visible:outline-offset-1 group-focus-visible:outline-[rgb(31,111,196)]';
const HOT = 'group-hover:bg-[rgba(55,53,47,0.1)] group-active:bg-[rgba(55,53,47,0.16)]';

function useFadeIn() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    ref.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: prefersReducedMotion() ? 0 : 220, easing: EASE, fill: 'backwards' });
  }, []);
  return ref;
}

export function DPad({ arrows, still, onGo, onCentre, centreRef, warm }: Steps) {
  const ref = useFadeIn();
  const [hot, setHot] = useState<DpadHot>(null);
  const shown = dpadLabelOf(arrows, hot);
  const hover = (h: Exclude<DpadHot, null>, near?: () => void) => ({
    onPointerEnter: () => { setHot(h); near?.(); }, onPointerLeave: () => setHot(v => (v === h ? null : v)),
    onFocus: (e: React.FocusEvent<HTMLElement>) => { if (e.currentTarget.matches(':focus-visible')) setHot(h); near?.(); }, onBlur: () => setHot(v => (v === h ? null : v)),
  });
  return (
    <div className="absolute left-0 z-20" style={{ top: DPAD_TOP }}>
      <div ref={ref} data-table-nav className="flex items-start gap-s2" style={{ pointerEvents: still ? undefined : 'none' }}>
        <div role="group" aria-label="Neighbour tables" className="grid shrink-0 border bg-white shadow-sm" style={{ ...NEXT_STYLE, borderRadius: DPAD_RADIUS, width: DPAD_BOX, height: DPAD_BOX, gridTemplateColumns: `repeat(3, ${DPAD_CELL}px)`, gridTemplateRows: `repeat(3, ${DPAD_CELL}px)` }}>
          {arrows.map(({ dir, label, to }) => {
            const Icon = ICON[dir];
            return (
              <button key={dir} type="button" aria-disabled={!to || undefined} aria-label={label ?? noTableName(dir)} title={label ?? undefined}
                onClick={to ? () => onGo(dir) : undefined} {...hover(dir)}
                className={`${CELL[dir]} group flex items-center justify-center outline-none ${to ? 'cursor-pointer' : 'cursor-default'}`}>
                <span className={`${FACE} ${to ? HOT : ''}`}>
                  <Icon size={CONTROL_ICON.md} weight="bold" aria-hidden style={{ color: to ? DPAD_INK.on : DPAD_INK.off }} />
                </span>
              </button>
            );
          })}
          <button ref={centreRef} type="button" aria-label={CENTRE} title={CENTRE} onClick={onCentre} onPointerDown={warm} {...hover('centre', warm)}
            className="col-start-2 row-start-2 group flex items-center justify-center outline-none cursor-pointer">
            <span className={`${FACE} ${HOT}`}>
              <SquaresFour size={CONTROL_ICON.md} weight="bold" aria-hidden style={{ color: DPAD_INK.on }} />
            </span>
          </button>
        </div>
        <span aria-hidden className="inline-grid text-small font-semibold whitespace-nowrap tabular-nums" style={{ color: MUTED, marginTop: (HEAD.title - SUBTITLE_LINE) / 2 - DPAD_TOP }}>
          {dpadLabels(arrows).map(n => <span key={n} style={{ gridArea: '1 / 1', visibility: n === shown ? 'visible' : 'hidden' }}>{n}</span>)}
        </span>
      </div>
    </div>
  );
}
