import { useEffect, useEffectEvent, useRef } from 'react';
import { dpadOf } from '@/lib/dpad';
import { type Way, hasOverview, onlyOverview, tableOfArrows } from '@/lib/overviewMachine';
import type { Dir } from '@/lib/tableGrid';
import { backToTables, openAllTables, stepTo } from '@/lib/tableSwitches';
import type { KeyedTable } from '@/lib/tables';
import type { Overview } from './useWay';

const KEYS: Record<string, Dir> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };

function useTableKeys(on: boolean, press: (key: string) => boolean) {
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (!on || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || window.scrollY > 8) return;
    if (e.target instanceof Element && e.target.closest('input, select, textarea, [contenteditable], dialog')) return;
    if (press(e.key)) e.preventDefault();
  });
  useEffect(() => {
    const listen = (e: KeyboardEvent) => onKey(e);
    addEventListener('keydown', listen, true);
    return () => removeEventListener('keydown', listen, true);
  }, []);
}

function useArrivalFocus({ shown, move }: Way) {
  const centre = useRef<HTMLButtonElement>(null), before = useRef(shown);
  useEffect(() => {
    if (move || shown === undefined) return;
    const was = before.current;
    before.current = shown;
    if (was === undefined || was === shown) return;
    const held = document.activeElement;
    if (held && held !== document.body && !held.closest('[data-overview]')) return;
    const to = shown ? centre.current : document.querySelector<HTMLElement>(`[data-overview-cell="${was}"]`);
    to?.focus({ preventScroll: true });
  }, [move, shown]);
  return centre;
}

export function useSteps({ way, change, target }: Overview, tables: KeyedTable[], rows: readonly (readonly string[])[]) {
  const key = tableOfArrows(way), arrows = dpadOf(rows, key, tables), still = !way.move;
  const onGo = (dir: Dir) => {
    const to = arrows.find(a => a.dir === dir)?.to;
    if (still && to) stepTo(to);
  };
  const back = () => { if (target !== null) backToTables(); };
  useTableKeys(hasOverview(way) && !onlyOverview(way), pressed => {
    if (pressed === 'Escape' && !way.landing) back();
    else if (KEYS[pressed]) onGo(KEYS[pressed]);
    else return false;
    return true;
  });
  const centreRef = useArrivalFocus(way);
  return key ? { arrows, still, onGo, onCentre: way.landing ? openAllTables : back, centreRef, warm: () => change({ kind: 'warm' }) } : null;
}
export type Steps = NonNullable<ReturnType<typeof useSteps>>;
