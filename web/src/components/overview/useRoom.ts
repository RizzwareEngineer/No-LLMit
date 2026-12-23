import { useLayoutEffect, useMemo, useState } from 'react';
import { sameFields } from '@/components/live/kept';
import { type Way, hasOverview } from '@/lib/overviewMachine';
import { gridOf } from '@/lib/tableGrid';
import type { KeyedTable } from '@/lib/tables';

type Room = { left: number; top: number; width: number; height: number; tableWidth: number };
const GAP = 6;

function roomOf(stage: HTMLElement, screen: HTMLElement): Room {
  const at = screen.getBoundingClientRect(), k = at.width / screen.offsetWidth || 1;
  const head = stage.parentElement!.previousElementSibling!.getBoundingClientRect(), button = screen.querySelector('[data-stats-button]')!.getBoundingClientRect();
  const top = (head.bottom - at.top) / k + GAP, bottom = (Math.min(innerHeight, button.top) - at.top) / k - GAP;
  return {
    left: (head.left - at.left) / k,
    top,
    width: head.width / k,
    height: bottom - top,
    tableWidth: stage.querySelector('[data-desk-table]')!.getBoundingClientRect().width / k,
  };
}

export function useRoom(stage: React.RefObject<HTMLElement | null>, way: Way, tables: KeyedTable[]) {
  const [room, setRoom] = useState<Room | null>(null), [hintHeight, setHintHeight] = useState(0);
  const measuring = hasOverview(way) && !way.move;
  useLayoutEffect(() => {
    const el = stage.current, screen = el?.closest('section');
    if (!measuring || !el || !screen) return;
    let live = true, last: Room | null = null;
    const measure = () => {
      if (!live) return;
      const next = roomOf(el, screen);
      if (last && sameFields(last, next)) return;
      last = next;
      setRoom(was => (was && sameFields(was, next) ? was : next));
      requestAnimationFrame(measure);
    };
    measure();
    const ro = new ResizeObserver(measure);
    for (const e of [screen, el, ...screen.children]) if (e !== el.parentElement) ro.observe(e);
    document.fonts?.ready.then(measure);
    return () => { live = false; ro.disconnect(); };
  }, [stage, measuring]);
  const grid = useMemo(() => (room ? gridOf(tables.map(t => t.key), room.width, room.height, hintHeight) : null), [room, tables, hintHeight]);
  return { place: room && grid ? { room, grid } : null, setHintHeight };
}
export type Place = NonNullable<ReturnType<typeof useRoom>['place']>;
